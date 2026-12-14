#!/bin/bash
# 片头 HEVC（H.265）版 HLS：同样画质码率约为 H.264 的一半，4K 只要约 10 Mbps。
# 输出 intro-hls/master-hevc.m3u8 + h720/h1080/h1440/h2160/ha/。浏览器支持 HEVC（Mac、iPhone、大部分 Windows）就用这套，不支持用 H.264 那套。
# 先跑 tools/make_intro_hls.sh（会重建 intro-hls/），再跑这个。
set -euo pipefail
SHOW="$(cd "$(dirname "$0")/.." && pwd)"
SRC="${SRC:-$SHOW/web/intro/opening_4k.mp4}"
OUT="$SHOW/intro-hls"; TMP="$SHOW/intro-hls-hevc.tmp"
[ -f "$OUT/master.m3u8" ] || { echo "先跑 tools/make_intro_hls.sh"; exit 1; }
rm -rf "$TMP"; mkdir -p "$TMP"; for i in a 720 1080 1440 2160; do mkdir -p "$TMP/h$i"; done
ffmpeg -hide_banner -y -i "$SRC" -filter_complex \
 "[0:v]split=4[a][b][c][d];[a]scale=-2:720:flags=lanczos,format=yuv420p[v0];[b]scale=-2:1080:flags=lanczos,format=yuv420p[v1];[c]scale=-2:1440:flags=lanczos,format=yuv420p[v2];[d]format=yuv420p[v3]" \
 -map "[v0]" -map "[v1]" -map "[v2]" -map "[v3]" -map 0:a \
 -c:v libx265 -preset medium -tag:v hvc1 -profile:v main \
 -x265-params "keyint=120:min-keyint=120:scenecut=0:open-gop=0:log-level=error" \
 -color_primaries bt709 -color_trc bt709 -colorspace bt709 \
 -crf:v:0 24 -maxrate:v:0 1500k  -bufsize:v:0 3000k \
 -crf:v:1 23 -maxrate:v:1 3000k  -bufsize:v:1 6000k \
 -crf:v:2 23 -maxrate:v:2 5500k  -bufsize:v:2 11000k \
 -crf:v:3 22 -maxrate:v:3 10000k -bufsize:v:3 20000k \
 -c:a aac -b:a 128k -ac 2 \
 -f hls -hls_time 2 -hls_playlist_type vod -hls_segment_type fmp4 -hls_flags independent_segments \
 -master_pl_name master-hevc.m3u8 -hls_fmp4_init_filename init.mp4 \
 -hls_segment_filename "$TMP/h%v/seg_%03d.m4s" \
 -var_stream_map "a:0,agroup:aud,name:a v:0,agroup:aud,name:720 v:1,agroup:aud,name:1080 v:2,agroup:aud,name:1440 v:3,agroup:aud,name:2160" \
 "$TMP/h%v/index.m3u8"
python3 - "$TMP/master-hevc.m3u8" <<'PY'
import re, sys; p = sys.argv[1]; L = open(p).read().split('\n'); out = []; skip = False
for x in L:
    if x.startswith('#EXT-X-STREAM-INF') and 'RESOLUTION=' not in x: skip = True; continue
    if skip: skip = False; continue
    out.append(re.sub(r'hvc1\.[0-9]+\.[0-9A-Fa-f]+\.L([0-9]+)\.[0-9A-Fa-f]+', r'hvc1.1.6.L\1.90', x))
open(p, 'w').write('\n'.join(out))
PY
rm -rf "$OUT"/h720 "$OUT"/h1080 "$OUT"/h1440 "$OUT"/h2160 "$OUT"/ha "$OUT/master-hevc.m3u8"
mv "$TMP"/h* "$OUT"/; mv "$TMP/master-hevc.m3u8" "$OUT"/; rmdir "$TMP"
du -sh "$OUT"/h*; cat "$OUT/master-hevc.m3u8"
