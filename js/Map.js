window.Map = function () {
  this.map = L.map($(".map").get(0), {
    attributionControl: false,
    keyboardPanOffset: 0,
  }).setView([0, 0], 0);

  this.turn = 0;

  return this;
};

Map.prototype.initLayers = function (tiles, events, civColors, cityHistories) {
  var self = this;

  // Per-replay colour lookup (distinct colour per major civ, black for
  // city-states). Falls back to the global palette if not supplied.
  this.civColors = civColors || {};

  // Remember the grid dimensions so we can map hex (col, row) -> map LatLng.
  this.rows = tiles.length;
  this.cols = tiles[0].length;

  // Track the state of each tile at every turn
  this.turnStates = [];
  var eventsByTurn = _.groupBy(events, "turn");
  var lastState = {};

  for (var t = events[0].turn; t <= events[events.length - 1].turn; t++) {
    // Start by copying last state
    var state = _.clone(lastState, true);

    var turnEvents = eventsByTurn[t] || [];

    for (var e = 0; e < turnEvents.length; e++) {
      var event = turnEvents[e];

      switch (event.type) {
        case "CITY_FOUNDED":
          var index = [event.x, event.y].join(",");
          state[index] = { owner: event.civ, city: event.city.name };
          break;

        case "TILES_CLAIMED":
          for (var i = 0; i < event.tiles.length; i++) {
            var tile = event.tiles[i];
            var index = [tile.x, tile.y].join(",");
            state[index] = state[index] || {};

            if (event.civ) {
              state[index].owner = event.civ;
            } else {
              delete state[index];
            }
          }

          break;

        case "CITIES_TRANSFERRED":
          for (var i = 0; i < event.tiles.length; i++) {
            var tile = event.tiles[i];
            var index = [tile.x, tile.y].join(",");
            state[index] = state[index] || {};
            state[index].owner = event.civ;
          }

          break;

        case "CITY_RAZED":
          var index = [event.x, event.y].join(",");

          if (state[index]) {
            delete state[index].city;
          }

          break;

        default:
          break;
      }
    }

    this.turnStates.push(state);

    lastState = state;
  }

  this.layers = {
    terrain: new HexLayer({
      hexes: tiles,
      zIndex: 10,
      drawHex: function (ctx, hex, cx, cy, x1, y1, x2, y2) {
        switch (hex.type) {
          case "GRASSLAND":
          case "PLAINS":
          case "DESERT":
          case "TUNDRA":
          case "SNOW":
          case "COAST":
          case "OCEAN":
            this.drawImage(ctx, hex.type, x1, y1, x2 - x1, y2 - y1);
            break;
          default:
            break;
        }
      },
    }),

    feature: new HexLayer({
      hexes: tiles,
      zIndex: 20,
      drawHex: function (ctx, hex, cx, cy, x1, y1, x2, y2) {
        switch (hex.feature) {
          case "ICE":
          case "JUNGLE":
          // case  'MARSH':
          // case  'OASIS':
          // case  'FLOOD_PLAINS':
          case "FOREST":
            this.drawImage(ctx, hex.feature, x1, y1, x2 - x1, y2 - y1);
            break;
          default:
            break;
        }
      },
    }),

    elevation: new HexLayer({
      hexes: tiles,
      zIndex: 20,
      drawHex: function (ctx, hex, cx, cy, x1, y1, x2, y2) {
        switch (hex.elevation) {
          case "MOUNTAIN":
          case "HILLS":
            this.drawImage(ctx, hex.elevation, x1, y1, x2 - x1, y2 - y1);
            break;
          default:
            break;
        }
      },
    }),

    territory: new HexLayer({
      hexes: tiles,
      zIndex: 30,
      overdraw: 1,
      cacheKeySuffix: function () {
        return "-territory-" + self.turn;
      },
      drawHex: function (ctx, hex, cx, cy, x1, y1, x2, y2) {
        if (!this.turnState) {
          return;
        }
        var state = this.turnState[hex.x + "," + hex.y];
        if (!state) {
          return;
        }

        if (state.owner && hex.type != "COAST" && hex.type != "OCEAN") {
          var civColors =
            self.civColors[state.owner] || CIV_COLORS[state.owner];
          var color = civColors ? civColors.territory : [0, 0, 0];
          ctx.fillStyle = `rgba(${color.join(",")}, 0.85)`;
          ctx.fill();
        }
      },
    }),

    city: new HexLayer({
      hexes: tiles,
      zIndex: 40,
      cacheKeySuffix: function () {
        return "-city-" + self.turn;
      },
      drawHex: function (ctx, hex, cx, cy, x1, y1, x2, y2) {
        if (!this.turnState) {
          return;
        }
        var state = this.turnState[hex.x + "," + hex.y];
        if (!state) {
          return;
        }

        if (state.city) {
          var civColors =
            self.civColors[state.owner] || CIV_COLORS[state.owner];
          var color = civColors ? civColors.city : [255, 255, 255];
          ctx.fillStyle = `rgba(${color.join(",")}, 0.85)`;
          ctx.fill();
        }
      },
    }),

    grid: new HexLayer({
      zIndex: 50,
      width: tiles[0].length,
      height: tiles.length,
      gridStyle: "rgba(255, 255, 255, 0.1)",
      drawHex: function (ctx, hex, cx, cy) {},
    }),
  };

  // Clickable city markers (ownership / growth / construction histories).
  this.buildCityMarkers(cityHistories);

  _.each(this.layers, (layer) => layer.addTo(this.map));

  // Add layer switcher
  var overlays = {
    Terrain: this.layers.terrain,
    Elevation: this.layers.elevation,
    Features: this.layers.feature,
    Territory: this.layers.territory,
    Cities: this.layers.city,
    "City info": this.layers.cityMarkers,
    Grid: this.layers.grid,
  };

  this.controls = {
    switcher: L.control.layers({}, overlays, {
      autoZIndex: false,
    }),
  };

  this.controls.switcher.addTo(this.map);

  this.renderTurn(events[0].turn);

  var north = 85;
  var west = -180;
  var south = north - tiles.length * 0.3888888889;
  var east = west + tiles[0].length * 2.4285714286;

  var bounds = [
    [south, west],
    [north, east],
  ];
  this.map.fitBounds(bounds);
};

Map.prototype.renderTurn = function (turn) {
  this.turn = turn;
  this.turnState = this.turnStates[turn];

  this.layers.city.turnState = this.turnState;
  this.layers.territory.turnState = this.turnState;

  if (this.layers.city._map) {
    this.layers.city.redraw();
  }
  if (this.layers.territory._map) {
    this.layers.territory.redraw();
  }

  this.updateCityMarkers(turn);
};

// Convert a hex grid coordinate (col, row) to a map LatLng. This mirrors the
// pixel placement HexLayer uses at zoom 0, then unprojects through Leaflet's
// CRS so markers land exactly on the rendered hexes.
Map.prototype.hexToLatLng = function (col, row) {
  var hexDistX = Math.sqrt(3); // baseHexWidth at zoom 0
  var hexDistY = 1.5; // baseHexHeight * 3/4 at zoom 0
  var x = col * hexDistX + (row % 2 ? hexDistX / 2 : 0);
  var y = (this.rows - 1 - row) * hexDistY + 1; // +hexHeight/2 origin offset
  return this.map.unproject([x, y], 0);
};

// Resolve a civ's display colour (territory tint preferred for visibility).
Map.prototype.colorFor = function (civ) {
  var cc = this.civColors[civ] || (window.CIV_COLORS && CIV_COLORS[civ]);
  if (!cc) {
    return [160, 160, 160];
  }
  return cc.territory || cc.city || [160, 160, 160];
};

// Build a clickable circle marker for every city lifecycle in the replay.
Map.prototype.buildCityMarkers = function (cityHistories) {
  var self = this;
  this.cityMarkerList = [];
  var markers = [];

  _.each(cityHistories || {}, function (lifecycles) {
    _.each(lifecycles, function (lifecycle) {
      var marker = L.circleMarker(self.hexToLatLng(lifecycle.x, lifecycle.y), {
        radius: 5,
        weight: 2,
        color: "#000",
        opacity: 0.9,
        fillColor: "#fff",
        fillOpacity: 0.95,
      });

      marker.bindPopup("", {
        maxWidth: 320,
        minWidth: 220,
        className: "city-popup-wrapper",
      });

      self.cityMarkerList.push({ lifecycle: lifecycle, marker: marker });
      markers.push(marker);
    });
  });

  this.layers.cityMarkers = L.layerGroup(markers);
};

// Show/hide city markers for the given turn and refresh their colour + popup
// so the history reflects what has happened up to that point in the replay.
Map.prototype.updateCityMarkers = function (turn) {
  if (!this.cityMarkerList || !this.layers || !this.layers.cityMarkers) {
    return;
  }

  var group = this.layers.cityMarkers;

  _.each(this.cityMarkerList, (item) => {
    var lifecycle = item.lifecycle;
    var marker = item.marker;

    var exists =
      lifecycle.foundedTurn <= turn &&
      (lifecycle.razedTurn == null || turn < lifecycle.razedTurn);

    if (!exists) {
      if (group.hasLayer(marker)) {
        group.removeLayer(marker);
      }
      return;
    }

    if (!group.hasLayer(marker)) {
      group.addLayer(marker);
    }

    var owner = this.currentOwner(lifecycle, turn);
    var color = this.colorFor(owner);
    marker.setStyle({ fillColor: "rgb(" + color.join(",") + ")" });

    // Leaflet 0.7.x circle markers don't expose setPopupContent; update the
    // bound popup directly (and refresh it if it's currently open).
    var html = this.cityPopupHtml(lifecycle, turn);
    if (marker._popup) {
      marker._popup.setContent(html);
      // If the popup is currently open, _map is set; refresh its layout.
      if (marker._popup._map && marker._popup.update) {
        marker._popup.update();
      }
    } else {
      marker.bindPopup(html, {
        maxWidth: 320,
        minWidth: 220,
        className: "city-popup-wrapper",
      });
    }
  });
};

// The civ that owns a city lifecycle as of the given turn.
Map.prototype.currentOwner = function (lifecycle, turn) {
  var owner = lifecycle.founder;
  for (var i = 0; i < lifecycle.owners.length; i++) {
    if (lifecycle.owners[i].turn <= turn) {
      owner = lifecycle.owners[i].civ;
    }
  }
  return owner;
};

// Render the HTML for a city's history popup, limited to events up to `turn`.
Map.prototype.cityPopupHtml = function (lifecycle, turn) {
  var self = this;

  function escapeHtml(str) {
    return String(str == null ? "" : str).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  function swatch(civ) {
    var color = self.colorFor(civ);
    return (
      '<span class="city-swatch" style="background:rgb(' +
      color.join(",") +
      ')"></span>'
    );
  }

  function section(title, entries) {
    var items = (entries || []).filter(function (e) {
      return e.turn <= turn;
    });

    var html =
      '<div class="city-section"><div class="city-section-head">' +
      title +
      "</div>";

    if (!items.length) {
      html +=
        '<div class="city-empty">No recorded ' +
        title.toLowerCase() +
        " events.</div>";
    } else {
      html +=
        '<ul class="city-list">' +
        items
          .map(function (e) {
            return (
              "<li>" +
              escapeHtml(e.text) +
              ' <span class="city-turn">turn ' +
              e.turn +
              "</span></li>"
            );
          })
          .join("") +
        "</ul>";
    }

    return html + "</div>";
  }

  var owners = lifecycle.owners.filter(function (o) {
    return o.turn <= turn;
  });
  var current = owners.length ? owners[owners.length - 1] : { civ: lifecycle.founder };
  var razed = lifecycle.razedTurn != null && lifecycle.razedTurn <= turn;

  var html = '<div class="city-popup">';
  html += '<div class="city-popup-title">' + escapeHtml(lifecycle.name) + "</div>";
  html +=
    '<div class="city-popup-sub">' +
    swatch(current.civ) +
    escapeHtml(current.civ || "Unknown") +
    (razed
      ? ' &middot; <span class="city-razed">Razed (turn ' +
        lifecycle.razedTurn +
        ")</span>"
      : "") +
    "</div>";

  // Ownership timeline.
  html +=
    '<div class="city-section"><div class="city-section-head">Ownership</div><ul class="city-list">';
  html +=
    "<li>" +
    swatch(lifecycle.founder) +
    "Founded by " +
    escapeHtml(lifecycle.founder || "Unknown") +
    ' <span class="city-turn">turn ' +
    lifecycle.foundedTurn +
    "</span></li>";
  owners.forEach(function (o) {
    if (o.kind === "captured") {
      html +=
        "<li>" +
        swatch(o.civ) +
        "Captured by " +
        escapeHtml(o.civ || "Unknown") +
        ' <span class="city-turn">turn ' +
        o.turn +
        "</span></li>";
    }
  });
  if (razed) {
    html +=
      '<li><span class="city-swatch city-swatch-x"></span>Razed by ' +
      escapeHtml(lifecycle.razedBy || "Unknown") +
      ' <span class="city-turn">turn ' +
      lifecycle.razedTurn +
      "</span></li>";
  }
  html += "</ul></div>";

  html += section("Growth", lifecycle.growth);
  html += section("Construction", lifecycle.construction);
  if (lifecycle.other && lifecycle.other.length) {
    html += section("Other", lifecycle.other);
  }

  html += "</div>";
  return html;
};
