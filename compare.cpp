#include <libraw/libraw.h>
#include <cstdio>
#include <cstring>
#include <string>
#include <chrono>
int writeDng(LibRaw&,const char*);
int main(int argc,char **argv){
 for(int i=1;i<argc;i++){
  const char *name=strrchr(argv[i],'/');std::string out=std::string(name?name+1:argv[i])+".dng";
  auto start=std::chrono::steady_clock::now();
  LibRaw r;int rc=r.open_file(argv[i]);if(!rc)rc=r.unpack();
  if(!rc)rc=writeDng(r,out.c_str());
  fprintf(stderr,"%s write (%d) %s %.3f seconds\n",argv[i],rc,libraw_strerror(rc),std::chrono::duration<double>(std::chrono::steady_clock::now()-start).count());
  if(rc) return 1;
  LibRaw d;rc=d.open_file(out.c_str());if(!rc)rc=d.unpack();
  if(rc){fprintf(stderr,"read %d %s\n",rc,libraw_strerror(rc));return 1;}
  auto a=r.imgdata.sizes,b=d.imgdata.sizes;
  if(a.raw_height!=b.raw_height || a.raw_width!=b.raw_width){fprintf(stderr,"dimensions differ\n");return 1;}
  long delta=0;unsigned maxdiff=0;
  for(int y=0;y<a.raw_height;y++)for(int x=0;x<a.raw_width;x++){
   int diff=r.imgdata.rawdata.raw_image[y*a.raw_pitch/2+x]-d.imgdata.rawdata.raw_image[y*b.raw_pitch/2+x];
   if(diff){delta++;if(abs(diff)>maxdiff) maxdiff=abs(diff);}
  }
  fprintf(stderr,"samples %ux%u, crop %ux%u, white %d, WB %.3f %.3f %.3f, %ld wrong values, max diff %d, %d errors\n",a.raw_width,a.raw_height,b.width,b.height,d.imgdata.color.maximum,d.imgdata.color.cam_mul[0],d.imgdata.color.cam_mul[1],d.imgdata.color.cam_mul[2],delta,maxdiff,d.error_count());
  if(delta) return 1;
 }
}
