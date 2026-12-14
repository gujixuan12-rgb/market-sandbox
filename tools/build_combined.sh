#!/bin/bash
# 合成 combined/（像素小城 + 上帝视角）。参数原样交给 build_combined.py，说明见那个文件开头或加 --help。
# 低优先级跑，不和正在跑的模拟抢 CPU。
cd "$(dirname "$0")/.." || exit 1
exec nice -n 15 /opt/homebrew/bin/python3 tools/build_combined.py "$@"
