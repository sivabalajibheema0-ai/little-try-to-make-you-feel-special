# pixel-gift

## Run locally
Browsers block reading image pixels from file:// pages, so use a tiny local server:

    cd pixel-gift
    python3 -m http.server 8000

Then open http://localhost:8000

## Publish free on GitHub Pages
1. Create a new public repository on github.com (e.g. `birthday-gift`).
2. Upload index.html, style.css, script.js and the assets folder (with photo.webp) to the repository root.
3. Go to Settings > Pages. Under "Build and deployment", set Source to "Deploy from a branch", Branch to `main`, folder `/ (root)`, then Save.
4. After about a minute your site is live at https://YOUR-USERNAME.github.io/birthday-gift/
