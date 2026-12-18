#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail

REPO="${REPO:-mehrabmasahi-hue/roqiyeh-classroom}"
BRANCH="online-school-v2"
ZIP_FILE="${1:-}"

echo "=== نصب نسخه آنلاین کلاس هوشمند ==="
if [ -z "$ZIP_FILE" ]; then
  for candidate in "$HOME/downloads/class-hooshmand-online-v2.zip" "$HOME/Downloads/class-hooshmand-online-v2.zip" "/storage/emulated/0/Download/class-hooshmand-online-v2.zip"; do
    if [ -f "$candidate" ]; then ZIP_FILE="$candidate"; break; fi
  done
fi
if [ -z "$ZIP_FILE" ] || [ ! -f "$ZIP_FILE" ]; then
  echo "فایل ZIP را از ChatGPT دانلود کن و مسیرش را وارد کن:"
  read -r ZIP_FILE
fi
[ -f "$ZIP_FILE" ] || { echo "فایل پیدا نشد: $ZIP_FILE"; exit 1; }

pkg update -y
pkg install -y git gh unzip zip
if ! gh auth status >/dev/null 2>&1; then
  gh auth login --hostname github.com --git-protocol https --web
fi

WORK="$HOME/class-hooshmand-online-v2-install"
DEST="$HOME/projects/roqiyeh-classroom"
mkdir -p "$WORK" "$HOME/projects"
rm -rf "$WORK/unpacked"
mkdir -p "$WORK/unpacked"
unzip -q "$ZIP_FILE" -d "$WORK/unpacked"
SRC="$WORK/unpacked/class-hooshmand-online-v2"
[ -f "$SRC/index.html" ] || { echo "ساختار ZIP معتبر نیست."; exit 1; }

if [ ! -d "$DEST/.git" ]; then
  gh repo clone "$REPO" "$DEST"
fi
cd "$DEST"
git fetch origin
git switch main
git pull --ff-only origin main

BACKUP="$HOME/roqiyeh-classroom-backup-$(date +%Y%m%d-%H%M%S).zip"
zip -qr "$BACKUP" . -x ".git/*"
echo "پشتیبان ساخته شد: $BACKUP"

git switch -C "$BRANCH"
find . -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
cp -a "$SRC/." .

if [ ! -f config.js ]; then cp config.example.js config.js; fi
echo
echo "تنظیم Supabase (کلید Publishable فقط؛ هرگز service_role را وارد نکن)"
read -r -p "Supabase Project URL: " SB_URL
read -r -s -p "Supabase Publishable key: " SB_KEY
echo
case "$SB_KEY" in sb_publishable_*) ;; *) echo "کلید Publishable معتبر نیست."; exit 1;; esac
python - "$SB_URL" "$SB_KEY" <<'PY'
from pathlib import Path
import json,sys
url,key=sys.argv[1],sys.argv[2]
Path("config.js").write_text(
"window.OC_SUPABASE_CONFIG = {\n  url: "+json.dumps(url)+",\n  anonKey: "+json.dumps(key)+"\n};\n",
encoding="utf-8")
PY

node --check online-classroom.js
git add -A
git commit -m "Replace classroom project with online classroom v2" || true
git push -u origin "$BRANCH"

echo
echo "نسخه جدید در شاخه $BRANCH آپلود شد."
echo "فایل SQL را در Supabase اجرا کن: supabase/online-school.sql"
echo "پشتیبان: $BACKUP"
echo
read -r -p "آیا می‌خواهی همین نسخه جایگزین main شود و برای GitHub Pages منتشر شود؟ (y/N): " ANSWER
if [[ "$ANSWER" == "y" || "$ANSWER" == "Y" ]]; then
  git switch main
  git pull --ff-only origin main
  git merge --no-ff "$BRANCH" -m "Deploy online classroom v2"
  git push origin main
  echo "نسخه روی main ارسال شد. وضعیت انتشار GitHub Pages را بررسی کن."
else
  echo "main دست‌نخورده ماند. برای انتشار بعداً شاخه را در GitHub ادغام کن."
fi
