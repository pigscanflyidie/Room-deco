# Room Deco

Open `Room-Deco.html` in this folder. That file is the whole app. The same page is also at `room deco/Room Deco.html`.

Camera capture needs the page served over http. From the `room deco` folder:

```bash
cd "room deco"
python3 -m http.server 8765
```

Then visit `http://localhost:8765`.

Upload or photograph your room. The picture is read into walls, a floor, and movable 3D furniture. Paste a product link and the product name in the address, or on the page, sets the piece and its size. Paste or drop a product picture and that picture is painted onto the 3D piece, including its color and pattern. Save a copy downloads `room-deco.json`, which Open can load again. The room also stays in this browser.
