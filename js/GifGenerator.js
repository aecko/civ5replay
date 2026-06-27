// Renders the replay map for every turn (start -> end) onto a single canvas
// and encodes the sequence into an animated GIF.
//
// The map in the viewer is drawn by Leaflet using several stacked canvas tile
// layers (see HexLayer / Map). Capturing those tiles directly is fiddly, so we
// instead re-render the whole map onto one offscreen canvas. We deliberately
// reuse the exact same `drawHex` callbacks defined in Map.js so the GIF looks
// identical to the live viewer (terrain images, civ territory colours, cities).
//
// Encoding is done with gif.js (loaded on demand from a CDN). gif.js needs a
// web worker; to keep things working from any origin we fetch the worker script
// and wrap it in a same-origin Blob URL.

window.GifGenerator = function (map, options) {
  this.map = map;

  options = options || {};
  this.startTurn = options.startTurn;
  this.endTurn = options.endTurn;

  // Largest output edge (px). Keeps the GIF a sane size and encoding fast.
  this.maxDimension = options.maxDimension || 720;

  // Per-frame delay in milliseconds.
  this.frameDelay = options.frameDelay || 150;

  // How many turns to render per animation-frame tick (keeps the UI alive).
  this.batchSize = options.batchSize || 4;
};

GifGenerator.GIF_CDN =
  "https://cdn.jsdelivr.net/npm/gif.js.optimized@1.0.1/dist/";

// Map.js defines `window.Map`, which shadows the native ES2015 `Map` that
// gif.js relies on internally. Grab a pristine native `Map` from a throwaway
// iframe so we can swap it in while the encoder runs.
GifGenerator.getNativeMap = function () {
  if (GifGenerator._nativeMap) {
    return GifGenerator._nativeMap;
  }

  var iframe = document.createElement("iframe");
  iframe.style.display = "none";
  document.body.appendChild(iframe);
  GifGenerator._nativeMap = iframe.contentWindow.Map;
  document.body.removeChild(iframe);

  return GifGenerator._nativeMap;
};

// Pointy-top hexagon: width is sqrt(3)/2 of the (vertex-to-vertex) height.
GifGenerator.HEX_RATIO = Math.sqrt(3) / 2;

GifGenerator.prototype._computeGeometry = function () {
  var tiles = this.map.layers.terrain.hexes; // 2D array [row][col]
  var rows = tiles.length;
  var cols = tiles[0].length;

  var ratio = GifGenerator.HEX_RATIO;

  // Full map extents in terms of hex height:
  //   width  = hexHeight * ratio * (cols + 0.5)
  //   height = hexHeight * (0.75 * (rows - 1) + 1)
  var hByWidth = this.maxDimension / (ratio * (cols + 0.5));
  var hByHeight = this.maxDimension / (0.75 * (rows - 1) + 1);

  var hexHeight = Math.max(6, Math.min(hByWidth, hByHeight));
  var hexWidth = ratio * hexHeight;
  var margin = Math.ceil(hexWidth * 0.5);

  return {
    tiles: tiles,
    rows: rows,
    cols: cols,
    hexHeight: hexHeight,
    hexWidth: hexWidth,
    margin: margin,
    width: Math.ceil(margin * 2 + hexWidth * (cols + 0.5)),
    height: Math.ceil(margin * 2 + hexHeight * (0.75 * (rows - 1) + 1)),
  };
};

// Centre of a hex. Row `a` is the tiles[] array index (0 = south/bottom),
// matching the flipped layout HexLayer uses, including the odd-row x shift.
GifGenerator.prototype._center = function (g, a, c) {
  var xshift = a % 2 ? g.hexWidth / 2 : 0;
  return {
    cx: g.margin + xshift + c * g.hexWidth + g.hexWidth / 2,
    cy: g.margin + (g.rows - 1 - a) * (g.hexHeight * 0.75) + g.hexHeight / 2,
  };
};

GifGenerator.prototype._hexPath = function (ctx, cx, cy, hexHeight) {
  var r = hexHeight / 2;
  ctx.beginPath();
  for (var i = 0; i <= 6; i++) {
    var angle = ((2 * Math.PI) / 6) * (i + 0.5);
    var vx = cx + r * Math.cos(angle);
    var vy = cy + r * Math.sin(angle);
    if (i === 0) {
      ctx.moveTo(vx, vy);
    } else {
      ctx.lineTo(vx, vy);
    }
  }
  ctx.closePath();
};

// Render one of the tile-data layers (terrain / feature / elevation /
// territory / city) by invoking its own drawHex callback per hex.
GifGenerator.prototype._drawLayer = function (ctx, g, layer) {
  var drawHex = layer.config.drawHex;
  if (!drawHex) {
    return;
  }

  for (var a = 0; a < g.rows; a++) {
    var row = g.tiles[a];
    if (!row) {
      continue;
    }

    for (var c = 0; c < g.cols; c++) {
      var hex = row[c];
      if (!hex) {
        continue;
      }

      var p = this._center(g, a, c);
      var halfW = g.hexWidth / 2;
      var halfH = g.hexHeight / 2;

      ctx.save();
      this._hexPath(ctx, p.cx, p.cy, g.hexHeight);
      ctx.clip();
      drawHex(
        ctx,
        hex,
        p.cx,
        p.cy,
        p.cx - halfW,
        p.cy - halfH,
        p.cx + halfW,
        p.cy + halfH,
      );
      ctx.restore();
    }
  }
};

GifGenerator.prototype._drawGrid = function (ctx, g) {
  var grid = this.map.layers.grid;
  var style = (grid && grid.config.gridStyle) || "rgba(255, 255, 255, 0.1)";

  ctx.strokeStyle = style;
  ctx.lineWidth = 1;

  for (var a = 0; a < g.rows; a++) {
    for (var c = 0; c < g.cols; c++) {
      if (!g.tiles[a] || !g.tiles[a][c]) {
        continue;
      }
      var p = this._center(g, a, c);
      this._hexPath(ctx, p.cx, p.cy, g.hexHeight);
      ctx.stroke();
    }
  }
};

// Static layers never change between turns, so render them once.
GifGenerator.prototype._buildBaseCanvas = function (g) {
  var canvas = document.createElement("canvas");
  canvas.width = g.width;
  canvas.height = g.height;

  var ctx = canvas.getContext("2d");

  // Ocean-ish backdrop for any tiles that aren't painted.
  ctx.fillStyle = "#0d1b2a";
  ctx.fillRect(0, 0, g.width, g.height);

  this._drawLayer(ctx, g, this.map.layers.terrain);
  this._drawLayer(ctx, g, this.map.layers.feature);
  this._drawLayer(ctx, g, this.map.layers.elevation);
  this._drawGrid(ctx, g);

  return canvas;
};

// Compose a single turn's frame: base map + that turn's territory + cities.
GifGenerator.prototype._renderFrame = function (base, g, turn) {
  var state = this.map.turnStates[turn];

  // The territory/city drawHex callbacks read `this.turnState` off the layer.
  this.map.turn = turn;
  this.map.layers.territory.turnState = state;
  this.map.layers.city.turnState = state;

  var canvas = document.createElement("canvas");
  canvas.width = g.width;
  canvas.height = g.height;

  var ctx = canvas.getContext("2d");
  ctx.drawImage(base, 0, 0);

  this._drawLayer(ctx, g, this.map.layers.territory);
  this._drawLayer(ctx, g, this.map.layers.city);

  return canvas;
};

// Load gif.js from the CDN and return a same-origin Blob URL for its worker.
GifGenerator.prototype._loadGifLib = function () {
  var base = GifGenerator.GIF_CDN;

  return new Promise(function (resolve, reject) {
    function loadWorker() {
      fetch(base + "gif.worker.js")
        .then(function (res) {
          if (!res.ok) {
            throw new Error("Worker download failed (HTTP " + res.status + ")");
          }
          return res.text();
        })
        .then(function (text) {
          var blob = new Blob([text], { type: "text/javascript" });
          resolve(URL.createObjectURL(blob));
        })
        .catch(reject);
    }

    if (window.GIF) {
      loadWorker();
      return;
    }

    var script = document.createElement("script");
    script.src = base + "gif.js";
    script.onload = loadWorker;
    script.onerror = function () {
      reject(
        new Error(
          "Could not load the GIF encoder from the CDN. An internet " +
            "connection is required the first time you export a GIF.",
        ),
      );
    };
    document.head.appendChild(script);
  });
};

// Generate the GIF. `onProgress(phase, fraction)` is called with phase
// 'rendering' or 'encoding' and a 0..1 fraction. Resolves with a Blob.
GifGenerator.prototype.generate = function (onProgress) {
  var self = this;

  return this._loadGifLib().then(function (workerUrl) {
    var g = self._computeGeometry();
    var base = self._buildBaseCanvas(g);

    // gif.js uses the native `Map`, but Map.js has replaced `window.Map`
    // with the Civ map constructor. Swap the native one in for the duration
    // of encoding, and always restore the Civ `Map` afterwards.
    var civMap = window.Map;
    window.Map = GifGenerator.getNativeMap();

    var gif = new GIF({
      workers: 2,
      quality: 10,
      width: g.width,
      height: g.height,
      workerScript: workerUrl,
      background: "#0d1b2a",
    });

    return new Promise(function (resolve, reject) {
      function restoreMap() {
        window.Map = civMap;
      }

      gif.on("finished", function (blob) {
        restoreMap();
        URL.revokeObjectURL(workerUrl);
        resolve(blob);
      });

      gif.on("progress", function (p) {
        if (onProgress) {
          onProgress("encoding", p);
        }
      });

      var total = self.endTurn - self.startTurn + 1;
      var turn = self.startTurn;

      function addBatch() {
        try {
          var batchEnd = Math.min(turn + self.batchSize, self.endTurn + 1);

          for (; turn < batchEnd; turn++) {
            var frame = self._renderFrame(base, g, turn);
            var delay =
              turn === self.endTurn ? self.frameDelay * 8 : self.frameDelay;
            gif.addFrame(frame, { delay: delay, copy: true });
          }

          if (onProgress) {
            onProgress("rendering", (turn - self.startTurn) / total);
          }

          if (turn <= self.endTurn) {
            setTimeout(addBatch, 0);
          } else {
            gif.render();
          }
        } catch (err) {
          restoreMap();
          reject(err);
        }
      }

      addBatch();
    });
  });
};
