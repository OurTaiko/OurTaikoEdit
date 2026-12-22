#!/bin/sh
# Has the C# of TJAParser and the old app write what the TypeScript is compared with, and renews
# the golden files kept beside the tests: sh reference/editor/run.sh [scale].
set -e
cd "$(dirname "$0")/../.."
dotnet run --project reference/editor -c Release -- "${1:-1}"
cp reference/out/editor/library-golden.jsonl external/OTView/tests/editor-golden.jsonl
cp reference/out/editor/language-golden.jsonl tests/language-golden.jsonl
