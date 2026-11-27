@echo off
cd /d "C:\My projects\PettyCash_Static_Web"
if not exist logs mkdir logs
echo === %DATE% %TIME% === >> logs\fb-post.log
node scripts\post-to-facebook-browser.cjs --max=10 >> logs\fb-post.log 2>&1
