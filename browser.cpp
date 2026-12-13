// SPDX-License-Identifier: LGPL-2.1-only
// Self-contained, one-photo renderer. The row mapping and exposure logic follow
// LibRaw 0.22.3 src/postprocessing/mem_image.cpp (LibRaw LLC, Dave Coffin).
// A single scanline feeds libjpeg-turbo, avoiding a full TIFF or RGB copy.
// This software is based in part on the work of the Independent JPEG Group.
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdint>
#include <cstring>
#include <ctime>
#include <stdexcept>
#include <string>
#include <vector>
#include <libraw/libraw.h>
#include <jpeglib.h>

namespace {
using Bytes=std::vector<unsigned char>;
void put16(Bytes& b,uint32_t v) {b.push_back(v); b.push_back(v>>8);}
void put32(Bytes& b,uint32_t v) {put16(b,v); put16(b,v>>16);}
void patch(Bytes& b,size_t at,uint32_t v) {
    for(int i=0;i<4;i++) b.at(at+i)=(v>>(i*8)) & 255;
}
// EXIF offsets are relative to the TIFF header, after "Exif" and two zeros.
struct Ifd {
    struct Tag { int id,type; uint32_t count; Bytes data; };
    std::vector<Tag> tags;
    void number(int id,uint32_t v,int type=3) {
        Bytes b;
        if(type==3) put16(b,v); else put32(b,v);
        tags.push_back({id,type,1,b});
    }
    void rational(int id,double v) {
        if(!(v>0 && v<4000)) return;
        Bytes b; put32(b,std::llround(v*1000000)); put32(b,1000000);
        tags.push_back({id,5,1,b});
    }
    template<size_t N> void text(int id,const char (&str)[N]) {
        Bytes b;
        for(unsigned char c:str) {if(!c) break; b.push_back(c>=32 && c<=126?c:' ');}
        if(b.empty()) return;
        b.push_back(0);
        tags.push_back({id,2,uint32_t(b.size()),b});
    }
    size_t write(Bytes& b) {
        std::sort(tags.begin(),tags.end(),[](const Tag&a,const Tag&z){return a.id<z.id;});
        size_t pointer=0;
        size_t next=b.size()-6+2+12*tags.size()+4;
        put16(b,tags.size());
        Bytes extra;
        for(const auto& t:tags) {
            put16(b,t.id);put16(b,t.type);put32(b,t.count);
            if(t.id==34665) pointer=b.size();
            if(t.data.size()<=4) {
                b.insert(b.end(),t.data.begin(),t.data.end());
                b.insert(b.end(),4-t.data.size(),0);
            } else {
                put32(b,next+extra.size());
                extra.insert(extra.end(),t.data.begin(),t.data.end());
                if(extra.size()%2) extra.push_back(0);
            }
        }
        put32(b,0); b.insert(b.end(),extra.begin(),extra.end());
        return pointer;
    }
};
Bytes exif(const libraw_data_t& raw, int w,int h) {
    const auto& meta=raw.other;
    Ifd main,sub;
    main.text(271,raw.idata.make); main.text(272,raw.idata.model);
    main.number(274,1); // actual pixels are already rotated
    main.text(305,"IIQ and KDC converter 1.2");
    main.number(34665,0,4);
    if(meta.timestamp>0) {
        char date[20]={}; std::tm local{};
        if(localtime_r(&meta.timestamp,&local) && strftime(date,20,"%Y:%m:%d %H:%M:%S",&local)==19) {
            main.text(306,date);sub.text(36867,date);sub.text(36868,date);
        }
    }
    sub.rational(33434,meta.shutter); sub.rational(33437,meta.aperture);
    if(meta.iso_speed>=1 && meta.iso_speed<=65535) sub.number(34855,std::lround(meta.iso_speed));
    sub.tags.push_back({36864,7,4,{'0','2','3','2'}});
    sub.rational(37386,meta.focal_len);sub.number(40961,1); // sRGB
    sub.number(40962,w,4);sub.number(40963,h,4);
    if (raw.lens.Lens[0]) sub.text(42036,raw.lens.Lens);
    else sub.text(42036,raw.lens.makernotes.Lens);
    Bytes b={'E','x','i','f',0,0,'I','I',42,0,8,0,0,0};
    size_t ref=main.write(b);patch(b,ref,b.size()-6);sub.write(b);
    return b;
}

class Renderer : public LibRaw {
public:
    void writeJpeg(FILE* stream) {
        auto& size=imgdata.sizes;
        auto& opts=imgdata.params;
        const auto histogram=libraw_internal_data.output_data.histogram;
        if(!histogram || !imgdata.image || imgdata.idata.colors!=3)
            throw std::runtime_error("Expected a developed colour image.");
        int w=size.width,h=size.height;
        if(w<2 || h<2 || int64_t(w)*h>300000000)
            throw std::runtime_error("Invalid image dimensions.");
        // Use the same gamma curve and auto exposure as the 16-bit TIFF writer.
        const int limit=int(w*h*opts.auto_bright_thr);
        int white=0;
        for(int channel=0;channel<3;channel++) {
            int bin=8191,total=0;
            while(bin>32 && (total+=histogram[channel][bin])<=limit) --bin;
            white=std::max(white,bin);
        }
        gamma_curve(opts.gamm[0],opts.gamm[1],2,int(white*8/opts.bright));
        size.iwidth=w;size.iheight=h;
        if(size.flip & 4) std::swap(w,h);
        const int start=flip_index(0,0);
        const int dx=flip_index(0,1)-start,dy=flip_index(1,0)-start;
        Bytes row(w*3);
        auto marker=exif(imgdata,w,h);
        jpeg_error_mgr error{};
        jpeg_compress_struct enc{};
        enc.err=jpeg_std_error(&error); // fatal codec errors exit only this worker process
        jpeg_create_compress(&enc);
        jpeg_stdio_dest(&enc,stream);
        enc.image_width=w; enc.image_height=h;
        enc.input_components=3; enc.in_color_space=JCS_RGB;
        jpeg_set_defaults(&enc);
        jpeg_set_quality(&enc,100,TRUE);
        enc.dct_method=JDCT_ISLOW;
        for (int c=0;c<3;++c) {
            enc.comp_info[c].h_samp_factor=1;
            enc.comp_info[c].v_samp_factor=1;
        }
        jpeg_start_compress(&enc,TRUE);
        jpeg_write_marker(&enc,JPEG_APP0+1,marker.data(),marker.size());
        for(int y=0;y<h;y++) {
            int at=start+y*dy;
            for(int x=0;x<w;x++,at+=dx) {
                for(int c=0;c<3;c++) {
                    const unsigned v=imgdata.color.curve[imgdata.image[at][c]];
                    row[3*x+c]=static_cast<unsigned char>((v+128)/257);
                }
            }
            JSAMPROW line=row.data();
            if(jpeg_write_scanlines(&enc,&line,1)!=1) throw std::runtime_error("JPEG write failed.");
        }
        jpeg_finish_compress(&enc);
        jpeg_destroy_compress(&enc);
    }
};

void check(int code) {
    if(code!=LIBRAW_SUCCESS) throw std::runtime_error(libraw_strerror(code));
}
}

#include <emscripten.h>
#include <memory>
extern int writeDng(LibRaw& raw, const char *path);
EM_JS(void, stage, (int step), {self.postMessage({step:step});});
static std::string failure;
extern "C" const char* lastError() {return failure.c_str();}

// The JS worker owns the source buffer and releases it after LibRaw goes out of scope.
// One RAW per instance keeps peak memory bounded even on a long batch.
extern "C" int convertRaw(void *input, size_t length, int mode) {
    const char *out="/result";
    failure.clear();
    try {
        if(!input || length<64) throw std::runtime_error("This file is empty or incomplete.");
        Renderer raw;
        if(!(raw.capabilities() & LIBRAW_CAPS_JPEG)) throw std::runtime_error("JPEG decoder unavailable.");
        stage(2);
        check(raw.open_buffer(input,length));
        auto& p=raw.imgdata.params;
        p.output_color=1; p.gamm[0]=1.0/2.4; p.gamm[1]=12.92;
        p.output_bps=16; p.output_tiff=mode==2; p.user_qual=3;
        if(!strcmp(raw.imgdata.idata.model,"DC120")) p.use_auto_wb=1;
        else p.use_camera_wb=1;
        stage(3);
        check(raw.unpack());
        if(raw.error_count()) throw std::runtime_error("Damaged or incomplete raw data.");
        stage(4);
        if(mode==0) {
            if(writeDng(raw,out)!=0) throw std::runtime_error("Cannot preserve this raw layout as DNG. Try JPEG or TIFF.");
        } else {
            check(raw.dcraw_process());
            stage(5);
            if(mode==1) {
                FILE* fp=fopen(out,"wb");
                if(!fp) throw std::runtime_error("Could not create JPEG in memory.");
                raw.writeJpeg(fp);
                if(fclose(fp)) throw std::runtime_error("Incomplete JPEG.");
            } else if(mode==2) check(raw.dcraw_ppm_tiff_writer(out));
            else throw std::runtime_error("Unknown output format.");
        }
        return 0;
    } catch(const std::exception& e) { failure=e.what(); }
      catch(...) { failure="The file could not be decoded."; }
    return 1;
}
