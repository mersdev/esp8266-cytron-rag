#!/bin/sh
set -eu
case "${1:---local}" in
  --local|--remote) scope=${1:---local} ;;
  *) exit 2 ;;
esac
upload() {
  node_modules/.bin/wrangler r2 object put "cytron-documents-staging/$1" -c backend/wrangler.jsonc "$scope" --file "$2"
}
for file in data/maker-esp32/*.pdf data/robo-pico/*.pdf data/robo-pico/*.png; do
  upload "${file#data/}" "$file"
done
upload corpus.json .build/corpus.json
