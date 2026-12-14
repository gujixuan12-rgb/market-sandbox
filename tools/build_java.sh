#!/bin/bash
# 不用 Maven 打包，直接把内核主代码编译到 kernel/target/classes（几秒钟）。第一次会用 mvnw 把依赖（Jackson）拷到 kernel/runtime/lib/。
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; PROJ="$ROOT/kernel"; OUT="$PROJ/target/classes"
cd "$PROJ"
[ -d runtime/lib ] || ./mvnw -q org.apache.maven.plugins:maven-dependency-plugin:3.6.1:copy-dependencies -DincludeScope=runtime -DoutputDirectory=runtime/lib
rm -rf "$OUT"; mkdir -p "$OUT"
find src/main/java -name '*.java' > "$PROJ/target/sources.txt"
javac -encoding UTF-8 --release 17 -nowarn -d "$OUT" -cp "runtime/lib/*" @"$PROJ/target/sources.txt" 2>&1 | grep -v '^Note:' || true
cp -R src/main/resources/. "$OUT/"
echo "已编译：$(find "$OUT" -name '*.class' | wc -l | tr -d ' ') 个类"
