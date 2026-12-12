# Room Deco

Open `Room-Deco.html` in this folder. That file is the whole app. The same page is also at `room deco/Room Deco.html`.

Camera capture needs the page served over http. From the `room deco` folder:

```bash
cd "room deco"
python3 -m http.server 8765
```

Then visit `http://localhost:8765`.

Upload or photograph one wall. The picture becomes the far wall of a 3D room. Lift furniture off that photo and drag it. Paste a product link to add a shape from the words in the link, or paste a picture to place the real product. Save a copy downloads `room-deco.json`, which Open can load again. The room also stays in this browser.
