#!/bin/bash
# 片头 → HLS 自适应清晰度（540p / 720p / 1080p / 1440p / 4K，60 帧 H.264，2 秒一段，fMP4）。
# 浏览器先拿低清晰度秒开，网速够就自动升档；屏幕多大最多拿多大。
#   bash tools/make_intro_hls.sh   输出到 intro-hls/（build_combined 会打进 combined/intro/hls/）
set -euo pipefail
SHOW="$(cd "$(dirname "$0")/.." && pwd)"
SRC="${SRC:-$SHOW/web/intro/opening_4k.mp4}"
OUT="$SHOW/intro-hls"; TMP="$SHOW/intro-hls.tmp"
rm -rf "$TMP"; mkdir -p "$TMP"; for i in a 540 720 1080 1440 2160; do mkdir -p "$TMP/v$i"; done
X="-preset slow -profile:v high -g 120 -keyint_min 120 -sc_threshold 0 -bf 3 -pix_fmt yuv420p -color_primaries bt709 -color_trc bt709 -colorspace bt709"
ffmpeg -hide_banner -y -i "$SRC" -filter_complex \
 "[0:v]split=5[a][b][c][d][e];[a]scale=-2:540:flags=lanczos[v0];[b]scale=-2:720:flags=lanczos[v1];[c]scale=-2:1080:flags=lanczos[v2];[d]scale=-2:1440:flags=lanczos[v3];[e]format=yuv420p[v4]" \
 -map "[v0]" -map "[v1]" -map "[v2]" -map "[v3]" -map "[v4]" -map 0:a \
 -c:v libx264 $X \
 -crf:v:0 21 -maxrate:v:0 1500k  -bufsize:v:0 3000k  -level:v:0 4.2 \
 -crf:v:1 21 -maxrate:v:1 2800k  -bufsize:v:1 5600k  -level:v:1 4.2 \
 -crf:v:2 20 -maxrate:v:2 5500k  -bufsize:v:2 11000k -level:v:2 4.2 \
 -crf:v:3 20 -maxrate:v:3 10000k -bufsize:v:3 20000k -level:v:3 5.1 \
 -crf:v:4 19 -maxrate:v:4 18000k -bufsize:v:4 36000k -level:v:4 5.2 \
 -c:a aac -b:a 128k -ac 2 \
 -f hls -hls_time 2 -hls_playlist_type vod -hls_segment_type fmp4 -hls_flags independent_segments \
 -master_pl_name master.m3u8 -hls_fmp4_init_filename init.mp4 \
 -hls_segment_filename "$TMP/v%v/seg_%03d.m4s" \
 -var_stream_map "a:0,agroup:aud,name:a v:0,agroup:aud,name:540 v:1,agroup:aud,name:720 v:2,agroup:aud,name:1080 v:3,agroup:aud,name:1440 v:4,agroup:aud,name:2160" \
 "$TMP/v%v/index.m3u8"
# 纯音频那一档只留在 EXT-X-MEDIA 里，别当成一档“清晰度”（老 Safari 自带播放器会选到它）
python3 - "$TMP/master.m3u8" <<'PY'
import sys; p = sys.argv[1]; L = open(p).read().split('\n'); out = []; skip = False
for x in L:
    if x.startswith('#EXT-X-STREAM-INF') and 'RESOLUTION=' not in x: skip = True; continue
    if skip: skip = False; continue
    out.append(x)
open(p, 'w').write('\n'.join(out))
PY
rm -rf "$OUT"; mv "$TMP" "$OUT"
du -sh "$OUT"/*; cat "$OUT/master.m3u8"
