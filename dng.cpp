// SPDX-License-Identifier: LGPL-2.1-only
// One image per LibRaw instance. The input file is read-only, and the unpacked
// IIQ mosaic is calibrated in place to keep browser memory use bounded.
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <ctime>
#include <initializer_list>
#include <memory>
#include <new>
#include <string>
#include <utility>
#include <vector>
#include <libraw/libraw.h>
#include <jpeglib.h>

namespace {
using Bytes = std::vector<uint8_t>;
constexpr unsigned tileSize = 256;
// The DC120's active mosaic is wider after correcting for rectangular pixels.
// Use one geometry for the DNG tags and the rendered preview.
constexpr unsigned dcBorder = 8, dcCropWidth = 832, dcCropHeight = 960;
constexpr unsigned dcScaleN = 80, dcScaleD = 52;
constexpr unsigned dcPreviewWidth = dcCropWidth * dcScaleN / dcScaleD;
static_assert(dcPreviewWidth == 1280 && dcCropWidth * dcScaleN % dcScaleD == 0);

template<size_t N>
std::string cameraText(const char (&field)[N]) {
    return std::string(field, std::find(field, field + N, '\0'));
}

void put16(Bytes &bytes, uint32_t n) {
    bytes.push_back(uint8_t(n));
    bytes.push_back(uint8_t(n >> 8));
}
void put32(Bytes &bytes, uint32_t n) {
    put16(bytes, n);
    put16(bytes, n >> 16);
}
void writeBytes(FILE *file, const void *data, size_t length) {
    if (std::fwrite(data, 1, length, file) != length) throw LIBRAW_IO_ERROR;
}
uint32_t position(FILE *file) {
    long p = std::ftell(file);
    if (p < 0) throw LIBRAW_IO_ERROR;
    if (uint64_t(p) > UINT32_MAX - 65536u) throw LIBRAW_TOO_BIG;
    return uint32_t(p);
}
void alignWord(FILE *file) {
    if ((position(file) & 1) && std::fputc(0, file) == EOF) throw LIBRAW_IO_ERROR;
}

// All TIFF offsets refer to the same file. Keep only the small directory and
// its out-of-line metadata in memory. The mosaic streams straight to disk.
struct Directory {
    struct Field {
        uint16_t id, type;
        uint32_t count;
        Bytes data;
    };
    std::vector<Field> fields;

    void bytes(uint16_t tag, const Bytes &values, uint16_t type = 1) {
        fields.push_back({tag, type, uint32_t(values.size()), values});
    }
    void text(uint16_t tag, const std::string &value) {
        if (value.empty()) return;
        Bytes data;
        for (unsigned char ch : value) data.push_back(ch >= 32 && ch <= 126 ? ch : ' ');
        data.push_back(0);
        bytes(tag, data, 2);
    }
    void shorts(uint16_t tag, std::initializer_list<unsigned> values) {
        Bytes data;
        for (auto value : values) put16(data, value);
        fields.push_back({tag, 3, uint32_t(values.size()), std::move(data)});
    }
    void longs(uint16_t tag, const std::vector<uint32_t> &values) {
        Bytes data;
        for (auto value : values) put32(data, value);
        fields.push_back({tag, 4, uint32_t(values.size()), std::move(data)});
    }
    void rational(uint16_t tag, double value) {
        if (!(value > 0 && value < 4000)) return;
        Bytes data;
        put32(data, uint32_t(std::llround(value * 1000000)));
        put32(data, 1000000);
        fields.push_back({tag, 5, 1, std::move(data)});
    }
    uint32_t write(FILE *file) {
        alignWord(file);
        uint32_t offset = position(file);
        std::sort(fields.begin(), fields.end(), [](const Field &a, const Field &b) {
            return a.id < b.id;
        });
        Bytes table, extra;
        put16(table, fields.size());
        const uint32_t base = offset + 6 + 12 * fields.size();
        for (const Field &f : fields) {
            put16(table, f.id);
            put16(table, f.type);
            put32(table, f.count);
            if (f.data.size() <= 4) {
                table.insert(table.end(), f.data.begin(), f.data.end());
                table.insert(table.end(), 4 - f.data.size(), 0);
            } else {
                put32(table, base + extra.size());
                extra.insert(extra.end(), f.data.begin(), f.data.end());
                if (extra.size() & 1) extra.push_back(0);
            }
        }
        put32(table, 0);
        writeBytes(file, table.data(), table.size());
        if (!extra.empty()) writeBytes(file, extra.data(), extra.size());
        return offset;
    }
};

struct LosslessEncoder {
    jpeg_compress_struct codec{};
    jpeg_error_mgr error{};

    LosslessEncoder() {
        codec.err = jpeg_std_error(&error);
        error.error_exit = [](j_common_ptr) { throw LIBRAW_IO_ERROR; };
    }
    ~LosslessEncoder() {
        if (codec.mem) jpeg_destroy_compress(&codec);
    }

    void write(FILE *file, const libraw_data_t &data, Directory &mosaic) {
        const auto &sizes = data.sizes;
        jpeg_create_compress(&codec);
        jpeg_stdio_dest(&codec, file);
        codec.image_width = tileSize / 2;
        codec.image_height = tileSize;
        // Each JPEG component codes every other sensel, so predictor 1 always
        // compares two samples of the same CFA colour. No point transform.
        codec.input_components = 2;
        codec.in_color_space = JCS_UNKNOWN;
        jpeg_set_defaults(&codec);
        codec.data_precision = 16;
        jpeg_enable_lossless(&codec, 1, 0);
        std::vector<uint32_t> offsets, lengths;
        J16SAMPLE edge[tileSize]{};
        for (unsigned y = 0; y < sizes.raw_height; y += tileSize) {
            for (unsigned x = 0; x < sizes.raw_width; x += tileSize) {
                alignWord(file);
                offsets.push_back(position(file));
                jpeg_start_compress(&codec, TRUE);
                const unsigned columns = std::min(tileSize, sizes.raw_width - x);
                while (codec.next_scanline < tileSize) {
                    const unsigned row = std::min(y + codec.next_scanline, unsigned(sizes.raw_height - 1));
                    J16SAMPROW line = data.rawdata.raw_image + size_t(row) * (sizes.raw_pitch / 2) + x;
                    if (columns < tileSize) {
                        std::copy_n(line, columns, edge);
                        std::fill(edge + columns, edge + tileSize, edge[columns - 1]);
                        line = edge;
                    }
                    if (jpeg16_write_scanlines(&codec, &line, 1) != 1) throw LIBRAW_IO_ERROR;
                }
                jpeg_finish_compress(&codec);
                lengths.push_back(position(file) - offsets.back());
            }
        }
        mosaic.shorts(322, {tileSize});
        mosaic.shorts(323, {tileSize});
        mosaic.longs(324, offsets);
        mosaic.longs(325, lengths);
    }
};

void rawMetadata(LibRaw &raw, Directory &mosaic, bool dc120) {
    const auto &s = raw.imgdata.sizes;
    const auto &color = raw.imgdata.color;
    mosaic.longs(254, {0});
    mosaic.longs(256, {s.raw_width});
    mosaic.longs(257, {s.raw_height});
    mosaic.shorts(258, {16});
    mosaic.shorts(259, {7});       // Lossless JPEG
    mosaic.shorts(262, {32803});   // CFA
    mosaic.shorts(277, {1});
    mosaic.shorts(284, {1});
    mosaic.shorts(339, {1});
    mosaic.shorts(33421, {2, 2});
    Bytes pattern;
    for (int y = 0; y < 2; ++y) {
        for (int x = 0; x < 2; ++x) {
            int channel = raw.COLOR(y, x);
            if (channel < 0 || channel > 3) throw LIBRAW_FILE_UNSUPPORTED;
            pattern.push_back(channel == 3 ? 1 : channel);
        }
    }
    mosaic.bytes(33422, pattern);
    mosaic.bytes(50710, {0, 1, 2});
    mosaic.shorts(50711, {1});
    mosaic.shorts(50714, {0});  // Phase One calibration already removed the black offset.
    mosaic.shorts(50717, {dc120 ? color.maximum : 65535u});
    Bytes scale;
    // DC120 uses rectangular photosites. Preserve every sample and declare its
    // original 1280 x 960 framing via the 832 x 960 crop and horizontal scale.
    put32(scale, dc120 ? dcScaleN : 1);
    put32(scale, dc120 ? dcScaleD : 1);
    put32(scale, 1);
    put32(scale, 1);
    mosaic.fields.push_back({50718, 5, 2, scale});
    if (dc120) {
        mosaic.shorts(50719, {dcBorder, dcBorder});
        mosaic.shorts(50720, {dcCropWidth, dcCropHeight});
        mosaic.shorts(50829, {0, 0, 976, 848});
    } else {
        unsigned top = s.top_margin, left = s.left_margin;
        mosaic.shorts(50719, {0, 0});
        mosaic.shorts(50720, {s.width, s.height});
        mosaic.shorts(50829, {top, left, top + s.height, left + s.width});
    }
}

void colorMetadata(const libraw_data_t &data, Directory &root, bool dc120) {
    // The DC120 has no embedded matrix or WB multipliers. DNGLab uses the
    // linear sRGB D65 basis and unity neutral for these files.
    static const double srgb[3][3] = {
        { 3.24045, -1.53713, -0.49853},
        {-0.96926,  1.87601,  0.04155},
        { 0.05564, -0.20402,  1.05722}
    };
    const auto &color = data.color;
    Bytes matrix, neutral;
    bool haveMatrix = false;
    for (int channel = 0; channel < 3; ++channel) {
        for (int axis = 0; axis < 3; ++axis) {
            double value = dc120 ? srgb[channel][axis] : color.cam_xyz[channel][axis];
            if (!std::isfinite(value) || std::abs(value) > 100) throw LIBRAW_DATA_ERROR;
            haveMatrix |= value != 0;
            put32(matrix, uint32_t(std::lround(value * 100000)));
            put32(matrix, 100000);
        }
        double gain = color.cam_mul[channel];
        if (!(gain > 0.001 && gain < 1000)) gain = 1;
        put32(neutral, uint32_t(std::lround(1000000 / gain)));
        put32(neutral, 1000000);
    }
    if (!haveMatrix) throw LIBRAW_FILE_UNSUPPORTED;
    root.fields.push_back({50721, 10, 9, matrix});
    root.fields.push_back({50728, 5, 3, neutral});
    root.shorts(50778, {21});  // D65
}

void cameraMetadata(FILE *file, const libraw_data_t &data, Directory &root, bool dc120) {
    static const unsigned orientations[] = {1, 2, 4, 3, 5, 8, 6, 7};
    const auto &meta = data.other;
    Directory exif;
    const auto make = cameraText(data.idata.make);
    const auto model = cameraText(data.idata.model);
    root.text(271, make);
    root.text(272, model);
    root.shorts(274, {orientations[data.sizes.flip & 7]});
    // Only the DC120 writer changed. Preserve the existing Phase One output.
    root.text(305, dc120 ? "IIQ and KDC converter 1.3" : "IIQ and KDC converter 1.2");
    root.text(315, cameraText(meta.artist));
    root.bytes(50706, {1, 4, 0, 0});
    root.bytes(50707, {1, 4, 0, 0});
    root.text(50708, make + " " + model);
    root.text(50735, cameraText(data.shootinginfo.BodySerial));
    if (meta.timestamp > 0) {
        std::tm tm{};
        char date[20]{};
        if (localtime_r(&meta.timestamp, &tm) &&
            std::strftime(date, sizeof(date), "%Y:%m:%d %H:%M:%S", &tm) == 19) {
            root.text(306, date);
            exif.text(36867, date);
            exif.text(36868, date);
        }
    }
    exif.rational(33434, meta.shutter);
    exif.rational(33437, meta.aperture);
    if (meta.iso_speed >= 1 && meta.iso_speed <= 65535)
        exif.shorts(34855, {unsigned(std::lround(meta.iso_speed))});
    exif.bytes(36864, {'0','2','3','2'}, 7);
    exif.rational(37386, meta.focal_len);
    exif.text(42035, cameraText(data.lens.LensMake));
    exif.text(42036, cameraText(data.lens.Lens[0] ? data.lens.Lens : data.lens.makernotes.Lens));
    exif.text(42037, cameraText(data.lens.LensSerial));
    root.longs(34665, {exif.write(file)});
}

bool writeThumbnail(LibRaw &raw, FILE *file, Directory &root) {
    auto &thumb = raw.imgdata.thumbnail;
    if (!thumb.thumb && thumb.twidth > 0 && thumb.theight > 0 &&
        thumb.twidth <= 2048 && thumb.theight <= 2048) {
        int result = raw.unpack_thumb();
        if (LIBRAW_FATAL_ERROR(result)) throw LIBRAW_DATA_ERROR;
    }
    if (!thumb.thumb || thumb.tformat != LIBRAW_THUMBNAIL_BITMAP || thumb.tcolors != 3 ||
        !thumb.twidth || !thumb.theight || thumb.twidth > 2048 || thumb.theight > 2048 ||
        thumb.tlength != unsigned(thumb.twidth) * thumb.theight * 3) return false;
    root.longs(254, {1});
    root.longs(256, {thumb.twidth});
    root.longs(257, {thumb.theight});
    root.shorts(258, {8, 8, 8});
    root.shorts(259, {1});
    root.shorts(262, {2});
    root.longs(273, {position(file)});
    root.shorts(277, {3});
    root.longs(278, {thumb.theight});
    root.longs(279, {thumb.tlength});
    root.shorts(284, {1});
    writeBytes(file, thumb.thumb, thumb.tlength);
    return true;
}

// DNG 1.7.1, pp. 13 and 21–22. Use one self-contained baseline JPEG strip in
// IFD0. The CFA tiles in the raw SubIFD are encoded separately and losslessly.
void writeDcPreview(LibRaw &raw, FILE *file, Directory &root) {
    // Called only after committing the unprocessed mosaic and its metadata.
    // Leave the pixels in sensor orientation since IFD0 carries Orientation.
    auto &params = raw.imgdata.params;
    params.output_color = 1;
    params.output_bps = 8;
    params.gamm[0] = 1.0 / 2.4;
    params.gamm[1] = 12.92;
    params.user_qual = 3;
    params.use_auto_wb = 1;
    params.use_camera_wb = 0;
    params.use_fuji_rotate = 0;  // Disable LibRaw's full-frame aspect stretch.
    params.user_flip = 0;
    raw.imgdata.sizes.flip = 0;
    if (raw.dcraw_process() != LIBRAW_SUCCESS || raw.error_count()) throw LIBRAW_DATA_ERROR;
    int w, h, channels, bits;
    raw.get_mem_image_format(&w, &h, &channels, &bits);
    if (w != int(dcCropWidth + 2 * dcBorder) || h != int(dcCropHeight + 2 * dcBorder) ||
        channels != 3 || bits != 8) throw LIBRAW_DATA_ERROR;
    Bytes rgb(size_t(w) * h * 3);
    if (raw.copy_mem_image(rgb.data(), w * 3, 0) != LIBRAW_SUCCESS) throw LIBRAW_DATA_ERROR;

    alignWord(file);
    const uint32_t start = position(file);
    jpeg_compress_struct enc{};
    jpeg_error_mgr error{};
    enc.err = jpeg_std_error(&error);
    error.error_exit = [](j_common_ptr) { throw LIBRAW_IO_ERROR; };
    struct Cleanup {
        jpeg_compress_struct &state;
        ~Cleanup() { if (state.mem) jpeg_destroy_compress(&state); }
    } cleanup{enc};
    jpeg_create_compress(&enc);
    jpeg_stdio_dest(&enc, file);
    enc.image_width = dcPreviewWidth;
    enc.image_height = dcCropHeight;
    enc.input_components = 3;
    enc.in_color_space = JCS_RGB;
    jpeg_set_defaults(&enc);
    jpeg_set_quality(&enc, 95, TRUE);
    for (int c = 0; c < 3; ++c) {
        enc.comp_info[c].h_samp_factor = 1;
        enc.comp_info[c].v_samp_factor = 1;
    }
    jpeg_start_compress(&enc, TRUE);
    Bytes row(dcPreviewWidth * 3);
    // Map pixel centres from the default crop into square display pixels.
    // Interpolate horizontally only. The 960 rows map one-to-one.
    for (unsigned y = 0; y < dcCropHeight; ++y) {
        const auto *src = rgb.data() + 3 * ((y + dcBorder) * w + dcBorder);
        for (unsigned x = 0; x < dcPreviewWidth; ++x) {
            constexpr unsigned unit = 2 * dcPreviewWidth;
            const int centre = int((2*x + 1) * dcCropWidth) - int(dcPreviewWidth);
            const unsigned pos = std::clamp(centre, 0, int((dcCropWidth - 1) * unit));
            const unsigned a = pos / unit, b = std::min(a + 1, dcCropWidth - 1);
            const unsigned mix = pos % unit;
            for (unsigned c = 0; c < 3; ++c) {
                const unsigned v = src[3*a+c] * (unit - mix) + src[3*b+c] * mix;
                row[3*x+c] = uint8_t((v + unit / 2) / unit);
            }
        }
        JSAMPROW line = row.data();
        if (jpeg_write_scanlines(&enc, &line, 1) != 1) throw LIBRAW_IO_ERROR;
    }
    jpeg_finish_compress(&enc);
    root.longs(254, {1});                  // Reduced-quality primary preview
    root.longs(256, {dcPreviewWidth});
    root.longs(257, {dcCropHeight});
    root.shorts(258, {8, 8, 8});
    root.shorts(259, {7});                 // Baseline JPEG
    root.shorts(262, {6});                 // YCbCr
    root.longs(273, {start});
    root.shorts(277, {3});
    root.longs(278, {dcCropHeight});
    root.longs(279, {position(file) - start});
    root.shorts(284, {1});
    root.shorts(530, {1, 1});              // 4:4:4
    root.longs(50970, {2});                // PreviewColorSpace = sRGB
}

void save(FILE *file, LibRaw &raw, bool dc120) {
    const uint8_t header[8] = {'I','I',42,0,0,0,0,0};
    writeBytes(file, header, sizeof(header));
    Directory root, image;
    const bool haveThumbnail = dc120 || writeThumbnail(raw, file, root);
    Directory &mosaic = haveThumbnail ? image : root;
    rawMetadata(raw, mosaic, dc120);
    colorMetadata(raw.imgdata, root, dc120);
    cameraMetadata(file, raw.imgdata, root, dc120);
    LosslessEncoder encoder;
    encoder.write(file, raw.imgdata, mosaic);
    if (haveThumbnail) root.longs(330, {image.write(file)});
    if (dc120) writeDcPreview(raw, file, root);
    Bytes firstDirectory;
    put32(firstDirectory, root.write(file));
    if (std::fseek(file, 4, SEEK_SET)) throw LIBRAW_IO_ERROR;
    writeBytes(file, firstDirectory.data(), firstDirectory.size());
}
} // namespace

int writeDng(LibRaw &raw, const char *path) {
    auto &data = raw.imgdata;
    const auto &s = data.sizes;
    const bool dc120 = data.idata.maker_index == LIBRAW_CAMERAMAKER_Kodak &&
                       cameraText(data.idata.model) == "DC120";
    const bool phaseOne = data.idata.maker_index == LIBRAW_CAMERAMAKER_PhaseOne;
    if ((!phaseOne && !dc120) || !data.rawdata.raw_image || data.idata.colors != 3 ||
        data.idata.filters < 1000 || !s.width || !s.height ||
        s.left_margin + s.width > s.raw_width || s.top_margin + s.height > s.raw_height ||
        s.raw_pitch != 2u * s.raw_width || uint64_t(s.raw_width) * s.raw_height > 300000000u)
        return LIBRAW_FILE_UNSUPPORTED;
    if (dc120 && (s.raw_width != 848 || s.raw_height != 976 ||
        (data.color.maximum != 255 && data.color.maximum != 510))) return LIBRAW_DATA_ERROR;

    std::unique_ptr<FILE, int (*)(FILE *)> file(std::fopen(path, "wb"), std::fclose);
    if (!file) return LIBRAW_IO_ERROR;
    int result = LIBRAW_SUCCESS;
    try {
        if (phaseOne) {
            auto *samples = data.rawdata.raw_image;
            int code = raw.phase_one_subtract_black(samples, samples);
            if (!code) code = raw.phase_one_correct();
            if (code || raw.error_count()) throw LIBRAW_DATA_ERROR;
        }
        save(file.get(), raw, dc120);
    } catch (LibRaw_errors code) {
        result = code;
    } catch (const std::bad_alloc &) {
        result = LIBRAW_UNSUFFICIENT_MEMORY;
    } catch (...) {
        result = LIBRAW_DATA_ERROR;
    }
    if (std::fclose(file.release()) && !result) result = LIBRAW_IO_ERROR;
    if (result) std::remove(path);
    return result;
}
