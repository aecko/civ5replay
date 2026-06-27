// Renders per-civ, per-turn statistic line charts from the replay datasets.
// Dependency-free: everything is drawn onto <canvas> elements so the project
// keeps its "nothing to install" promise.
window.Charts = function (replay) {
  this.replay = replay;

  this.$overlay = $("#charts-overlay");
  this.$tabs = this.$overlay.find(".charts-tabs");
  this.$grid = this.$overlay.find(".charts-grid");
  this.$legend = this.$overlay.find(".charts-legend");
  this.$civList = this.$overlay.find(".charts-civ-list");

  // Available charts are derived from whatever REPLAYDATASET_* datasets the
  // loaded replay actually contains (see buildSpecs / CHART_CATALOG).
  this.allSpecs = [];
  this.specsByKey = {};

  // Current view: "all" (overview grid of the default stats) or a single
  // dataset key.
  this.view = "all";

  // Keys currently drawn (overview subset or the single focused key).
  this.visibleKeys = [];

  // Civ name -> true when the user has toggled it off in the legend.
  this.hiddenCivs = {};

  this.build();

  // Keep charts crisp when the window is resized while the overlay is open.
  $(window).on("resize.charts", () => {
    if (!this.$overlay.hasClass("hidden")) {
      this.render();
    }
  });

  return this;
};

// Build the list of charted civs (majors only - city-states would clutter the
// graph and share a single black colour), plus the tabs, civ chooser and
// canvas cells.
Charts.prototype.build = function () {
  var self = this;

  // Series, one per major civ. We keep the original civ index so we can look
  // the civ up in the per-civ dataset arrays.
  this.series = [];
  _.each(this.replay.civs, function (civ, civIndex) {
    if (!civ || !civ.name) {
      return;
    }
    var color = self.replay.civColors[civ.name];
    if (!color || color.isCityState) {
      return;
    }
    self.series.push({
      civIndex: civIndex,
      name: civ.name,
      color: rgbArrayToCss(color.territory || color.city || [200, 200, 200]),
    });
  });

  this.buildSpecs();
  this.ensureTooltip();
  this.buildControls();
  this.buildCivChooser();
  this.setView("all");
};

// Inspect the replay's datasets and build the list of chartable stats. Only
// datasets that are actually present (and contain data) become available. Each
// gets a friendly title + category from CHART_CATALOG, falling back to a
// prettified key for anything not in the catalog.
Charts.prototype.buildSpecs = function () {
  var self = this;
  var datasets = this.replay.datasets || {};

  this.allSpecs = [];
  this.specsByKey = {};

  function register(key, title, category) {
    if (self.specsByKey[key]) return;
    if (!datasetHasData(datasets[key])) return;
    var spec = { key: key, title: title, category: category || "Other" };
    self.allSpecs.push(spec);
    self.specsByKey[key] = spec;
  }

  // Catalog entries first, so they appear in a sensible curated order.
  _.each(CHART_CATALOG, function (entry) {
    register(entry.key, entry.title, entry.category);
  });

  // Any remaining datasets present in the replay but unknown to the catalog.
  _.each(datasets, function (series, key) {
    register(key, prettifyDatasetKey(key), "Other");
  });

  // Overview grid: curated defaults that exist, else the first few available.
  this.overviewKeys = _.filter(DEFAULT_OVERVIEW_KEYS, function (key) {
    return !!self.specsByKey[key];
  });
  if (!this.overviewKeys.length) {
    this.overviewKeys = _.pluck(this.allSpecs.slice(0, 6), "key");
  }
};

// Top controls: an "Overview" button (all default charts) plus a dropdown that
// lists every dataset present in this replay, grouped by category, so the user
// can focus any single stat.
Charts.prototype.buildControls = function () {
  var self = this;
  this.$tabs.empty();

  $('<button class="charts-tab"></button>')
    .text("Overview")
    .attr("data-view", "all")
    .on("click", function () {
      self.setView("all");
    })
    .appendTo(this.$tabs);

  var $select = $('<select class="charts-select"></select>');
  $('<option value="all">\u2014 Focus a stat \u2026 \u2014</option>').appendTo(
    $select,
  );

  var byCat = _.groupBy(this.allSpecs, "category");
  var order = CATEGORY_ORDER.concat(
    _.difference(_.keys(byCat), CATEGORY_ORDER),
  );

  _.each(order, function (cat) {
    var specs = byCat[cat];
    if (!specs || !specs.length) return;
    var $group = $("<optgroup></optgroup>").attr("label", cat);
    _.each(specs, function (spec) {
      $("<option></option>")
        .attr("value", spec.key)
        .text(spec.title)
        .appendTo($group);
    });
    $select.append($group);
  });

  $select.on("change", function () {
    self.setView($(this).val());
  });

  this.$select = $select;
  this.$tabs.append($select);
};

// Per-civ checkboxes plus All / None shortcuts.
Charts.prototype.buildCivChooser = function () {
  var self = this;
  this.$legend.empty();

  var $controls = $('<div class="charts-civ-controls"></div>');
  $('<button class="charts-civ-btn"></button>')
    .text("All")
    .on("click", function () {
      self.setAllCivs(true);
    })
    .appendTo($controls);
  $('<button class="charts-civ-btn"></button>')
    .text("None")
    .on("click", function () {
      self.setAllCivs(false);
    })
    .appendTo($controls);
  this.$legend.append($controls);

  var $list = $('<div class="charts-civ-list"></div>');
  this.$civList = $list;

  _.each(this.series, function (s) {
    var $item = $('<span class="charts-legend-item"></span>')
      .attr("data-civ", s.name)
      .toggleClass("off", !!self.hiddenCivs[s.name])
      .on("click", function () {
        self.hiddenCivs[s.name] = !self.hiddenCivs[s.name];
        $(this).toggleClass("off", !!self.hiddenCivs[s.name]);
        self.render();
      });

    $('<span class="charts-legend-swatch"></span>')
      .css("background-color", s.color)
      .appendTo($item);

    $('<span class="charts-legend-label"></span>').text(s.name).appendTo($item);

    $item.appendTo($list);
  });

  this.$legend.append($list);
};

// Show or hide every civ at once.
Charts.prototype.setAllCivs = function (show) {
  var self = this;
  _.each(this.series, function (s) {
    self.hiddenCivs[s.name] = !show;
  });
  this.$civList.children().toggleClass("off", !show);
  this.render();
};

Charts.prototype.ensureTooltip = function () {
  // Shared tooltip that follows the cursor when hovering a line.
  this.$tooltip = $("#charts-tooltip");
  if (!this.$tooltip.length) {
    this.$tooltip = $(
      '<div id="charts-tooltip" class="charts-tooltip hidden"></div>',
    );
    $("body").append(this.$tooltip);
  }
};

// Lazily create the cell (title + canvas) for a stat the first time it's shown.
// Cells are cached on the spec so toggling views reuses the same canvas.
Charts.prototype.ensureCell = function (spec) {
  if (spec.$cell) {
    return spec.$cell;
  }

  var self = this;
  var $cell = $('<div class="chart-cell active"></div>').attr(
    "data-key",
    spec.key,
  );
  $('<div class="chart-title"></div>').text(spec.title).appendTo($cell);

  var $canvasWrap = $('<div class="chart-canvas-wrap"></div>');
  var canvas = document.createElement("canvas");
  $canvasWrap.append(canvas);
  $cell.append($canvasWrap);

  // Clicking a chart in the overview focuses it.
  $cell.on("click", function () {
    if (self.view === "all") {
      self.setView(spec.key);
    }
  });

  // Hover tooltips: track the cursor over the canvas and report the nearest
  // line's value.
  $(canvas).on("mousemove", function (e) {
    self.onHover(spec, e);
  });
  $(canvas).on("mouseleave", function () {
    self.clearHover(spec);
  });

  spec.canvas = canvas;
  spec.$cell = $cell;
  return $cell;
};

// Find the data point nearest the cursor and show a tooltip + marker.
Charts.prototype.onHover = function (spec, e) {
  var geom = spec.geom;
  if (!geom) {
    this.clearHover(spec);
    return;
  }

  var rect = spec.canvas.getBoundingClientRect();
  var mx = e.clientX - rect.left;
  var my = e.clientY - rect.top;

  // Only consider hovers inside the plot area.
  var plot = geom.plot;
  if (
    mx < plot.x - 4 ||
    mx > plot.x + plot.w + 4 ||
    my < plot.y - 4 ||
    my > plot.y + plot.h + 4
  ) {
    this.clearHover(spec);
    return;
  }

  var best = null;
  var bestDist = Infinity;

  _.each(geom.lines, function (line) {
    _.each(line.pixels, function (px) {
      var dx = px.x - mx;
      var dy = px.y - my;
      var dist = dx * dx + dy * dy;
      if (dist < bestDist) {
        bestDist = dist;
        best = { px: px, name: line.name, color: line.color };
      }
    });
  });

  // ~26px snap radius (squared).
  if (!best || bestDist > 26 * 26) {
    this.clearHover(spec);
    return;
  }

  spec.hover = {
    x: best.px.x,
    y: best.px.y,
    color: best.color,
  };
  this.drawChart(spec);

  // Position the tooltip near the cursor.
  this.$tooltip
    .html(
      '<span class="charts-tooltip-civ"><span class="charts-tooltip-swatch" style="background-color:' +
        best.color +
        '"></span>' +
        escapeHtml(best.name) +
        "</span>" +
        '<span class="charts-tooltip-row">Turn ' +
        best.px.turn +
        "</span>" +
        '<span class="charts-tooltip-row charts-tooltip-value">' +
        best.px.value.toLocaleString() +
        "</span>",
    )
    .removeClass("hidden")
    .css({
      left: e.clientX + 14 + "px",
      top: e.clientY + 14 + "px",
    });
};

Charts.prototype.clearHover = function (spec) {
  if (this.$tooltip) {
    this.$tooltip.addClass("hidden");
  }
  if (spec.hover) {
    spec.hover = null;
    this.drawChart(spec);
  }
};

// Switch between the overview grid and a single focused chart. `view` is
// either "all" or a dataset key.
Charts.prototype.setView = function (view) {
  var self = this;

  // Fall back to overview if asked for a stat that isn't available.
  if (view !== "all" && !this.specsByKey[view]) {
    view = "all";
  }
  this.view = view;

  // Drop any active hover so a stale marker / tooltip doesn't linger.
  if (this.$tooltip) {
    this.$tooltip.addClass("hidden");
  }
  _.each(this.allSpecs, function (spec) {
    spec.hover = null;
  });

  var single = view !== "all";
  this.visibleKeys = single ? [view] : this.overviewKeys.slice();

  // Reflect the current selection in the controls.
  this.$tabs.find(".charts-tab").toggleClass("active", !single);
  if (this.$select) {
    this.$select.val(single ? view : "all");
  }

  // Populate the grid with just the visible cells (cached cell nodes are
  // detached rather than destroyed so they can be reused).
  this.$grid.toggleClass("single", single);
  this.$grid.children().detach();

  _.each(this.visibleKeys, function (key) {
    var spec = self.specsByKey[key];
    if (!spec) return;
    self.ensureCell(spec);
    spec.$cell.toggleClass("clickable", !single);
    self.$grid.append(spec.$cell);
  });

  this.render();
};

// (Re)draw the currently visible chart(s). Safe to call repeatedly; sizes
// canvases to their current layout box so it works after the overlay becomes
// visible / resizes.
Charts.prototype.render = function () {
  var self = this;
  _.each(this.visibleKeys, function (key) {
    var spec = self.specsByKey[key];
    if (spec) {
      self.drawChart(spec);
    }
  });
};

Charts.prototype.drawChart = function (spec) {
  var canvas = spec.canvas;
  if (!canvas) {
    return;
  }

  var rect = canvas.parentNode.getBoundingClientRect();
  var dpr = window.devicePixelRatio || 1;
  var W = Math.max(rect.width, 1);
  var H = Math.max(rect.height, 1);

  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  canvas.style.width = W + "px";
  canvas.style.height = H + "px";

  var ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);

  var dataset = this.replay.datasets[spec.key];

  // Collect the visible lines and the data extents.
  var lines = [];
  var xMin = Infinity,
    xMax = -Infinity,
    yMin = Infinity,
    yMax = -Infinity;

  if (dataset) {
    var self = this;
    _.each(this.series, function (s) {
      if (self.hiddenCivs[s.name]) {
        return;
      }
      var points = dataset[s.civIndex];
      if (!points || !points.length) {
        return;
      }
      _.each(points, function (p) {
        if (p.turn < xMin) xMin = p.turn;
        if (p.turn > xMax) xMax = p.turn;
        if (p.value < yMin) yMin = p.value;
        if (p.value > yMax) yMax = p.value;
      });
      lines.push({ name: s.name, color: s.color, points: points });
    });
  }

  if (!lines.length) {
    ctx.fillStyle = "#7a7a5a";
    ctx.font = "12px Verdana, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("No data", W / 2, H / 2);
    spec.geom = null;
    return;
  }

  // Pad the y-range a touch and always include zero so trends read clearly.
  if (yMin > 0) yMin = 0;
  if (yMax < 0) yMax = 0;
  if (yMin === yMax) {
    yMin -= 1;
    yMax += 1;
  }
  if (xMin === xMax) {
    xMax = xMin + 1;
  }

  var padL = 46,
    padR = 12,
    padT = 10,
    padB = 22;
  var plotW = W - padL - padR;
  var plotH = H - padT - padB;

  var xOf = function (t) {
    return padL + ((t - xMin) / (xMax - xMin)) * plotW;
  };
  var yOf = function (v) {
    return padT + (1 - (v - yMin) / (yMax - yMin)) * plotH;
  };

  // Plot background.
  ctx.fillStyle = "rgba(255, 255, 200, 0.03)";
  ctx.fillRect(padL, padT, plotW, plotH);

  // Y gridlines + labels.
  ctx.strokeStyle = "rgba(227, 195, 125, 0.18)";
  ctx.fillStyle = "#bdb389";
  ctx.font = "10px Verdana, sans-serif";
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  ctx.lineWidth = 1;

  var yTicks = niceTicks(yMin, yMax, 4);
  _.each(yTicks, function (v) {
    var y = yOf(v);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();
    ctx.fillText(formatNumber(v), padL - 5, y);
  });

  // Zero baseline emphasised.
  if (yMin < 0 && yMax > 0) {
    ctx.strokeStyle = "rgba(227, 195, 125, 0.45)";
    ctx.beginPath();
    ctx.moveTo(padL, yOf(0));
    ctx.lineTo(padL + plotW, yOf(0));
    ctx.stroke();
  }

  // X labels (start, middle, end).
  ctx.fillStyle = "#bdb389";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  var xTicks = [xMin, Math.round((xMin + xMax) / 2), xMax];
  _.each(_.uniq(xTicks), function (t) {
    ctx.fillText("T" + t, xOf(t), padT + plotH + 4);
  });

  // Lines.
  ctx.lineWidth = 1.5;
  ctx.lineJoin = "round";
  _.each(lines, function (line) {
    ctx.strokeStyle = line.color;
    ctx.beginPath();
    line.pixels = [];
    _.each(line.points, function (p, i) {
      var x = xOf(p.turn);
      var y = yOf(p.value);
      line.pixels.push({ x: x, y: y, turn: p.turn, value: p.value });
      if (i === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    });
    ctx.stroke();
  });

  // Remember the geometry so the mouse handlers can hit-test against the lines.
  spec.geom = {
    lines: lines,
    plot: { x: padL, y: padT, w: plotW, h: plotH },
  };

  // Hover highlight + marker for the point nearest the cursor.
  var hover = spec.hover;
  if (hover) {
    ctx.save();
    // Vertical guide line.
    ctx.strokeStyle = "rgba(227, 195, 125, 0.35)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(hover.x, padT);
    ctx.lineTo(hover.x, padT + plotH);
    ctx.stroke();

    // Highlighted point.
    ctx.fillStyle = hover.color;
    ctx.strokeStyle = "#06140f";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(hover.x, hover.y, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
};

// --- helpers ---------------------------------------------------------------

function rgbArrayToCss(rgb) {
  return "rgb(" + rgb[0] + ", " + rgb[1] + ", " + rgb[2] + ")";
}

// True if a per-civ dataset (array of point arrays) contains any data.
function datasetHasData(perCiv) {
  if (!perCiv) return false;
  for (var i = 0; i < perCiv.length; i++) {
    if (perCiv[i] && perCiv[i].length) return true;
  }
  return false;
}

// Fallback title for datasets not in the catalog: strip the prefix and
// title-case the remainder as best we can.
function prettifyDatasetKey(key) {
  var s = String(key).replace(/^REPLAYDATASET_/, "");
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

// Display order for the dataset picker's category groups.
var CATEGORY_ORDER = [
  "Economy",
  "Happiness",
  "Gold",
  "Military",
  "Tiles & Workers",
  "Great People",
  "Misc",
  "Other",
];

// Stats shown in the overview grid by default (only those present are used).
var DEFAULT_OVERVIEW_KEYS = [
  "REPLAYDATASET_SCORE",
  "REPLAYDATASET_GOLDPERTURN",
  "REPLAYDATASET_SCIENCEPERTURN",
  "REPLAYDATASET_CULTUREPERTURN",
  "REPLAYDATASET_FAITHPERTURN",
  "REPLAYDATASET_PRODUCTIONPERTURN",
];

// Friendly titles + categories for the known REPLAYDATASET_* keys. Anything a
// replay contains that isn't listed here still shows up under "Other".
var CHART_CATALOG = (function () {
  var c = [];
  function add(name, title, category) {
    c.push({ key: "REPLAYDATASET_" + name, title: title, category: category });
  }

  // Economy & yields
  add("SCORE", "Score", "Economy");
  add("PRODUCTIONPERTURN", "Production / Turn", "Economy");
  add("FOODPERTURN", "Food / Turn", "Economy");
  add("GOLDPERTURN", "Gold / Turn", "Economy");
  add("SCIENCEPERTURN", "Science / Turn", "Economy");
  add("CULTUREPERTURN", "Culture / Turn", "Economy");
  add("FAITHPERTURN", "Faith / Turn", "Economy");
  add("TOTALGOLD", "Total Gold", "Economy");
  add("TOTALCULTURE", "Total Culture", "Economy");
  add("TOTALFAITH", "Total Faith", "Economy");
  add("TOTALLAND", "Total Land", "Economy");
  add("POPULATION", "Population", "Economy");
  add("CITYCOUNT", "Cities", "Economy");
  add("TECHSKNOWN", "Techs Known", "Economy");
  add("NUMBEROFPOLICIES", "Policies", "Economy");

  // Happiness
  add("HAPPINESS", "Happiness", "Happiness");
  add("UNHAPPINESS", "Unhappiness", "Happiness");
  add("EXCESSHAPPINESS", "Excess Happiness", "Happiness");
  add("GOLDENAGETURNS", "Golden Age Turns", "Happiness");

  // Gold income / expenses
  add("GPTCITYCONNECTIONS", "Gold: City Connections", "Gold");
  add("GPTINTERNATIONALTRADE", "Gold: International Trade", "Gold");
  add("GPTDEALS", "Gold: Deals", "Gold");
  add("UNITMAINTENANCE", "Unit Maintenance", "Gold");
  add("BUILDINGMAINTENANCE", "Building Maintenance", "Gold");
  add("IMPROVEMENTMAINTENANCE", "Improvement Maintenance", "Gold");
  add("GOLDSPENTBUYS", "Gold Spent: Purchases", "Gold");
  add("GOLDSPENTUPGRADES", "Gold Spent: Upgrades", "Gold");
  add("GOLDFROMBULLING", "Gold from Bullying", "Gold");

  // Military & combat
  add("MILITARYMIGHT", "Military Might", "Military");
  add("NUMTRAINEDUNITS", "Units Trained", "Military");
  add("NUMLOSTUNITS", "Units Lost", "Military");
  add("NUMKILLEDUNITS", "Units Killed", "Military");
  add("DAMAGEDEALTTOUNITS", "Damage Dealt to Units", "Military");
  add("DAMAGEDEALTTOCITIES", "Damage Dealt to Cities", "Military");
  add("DAMAGETAKENBYUNITS", "Damage Taken by Units", "Military");
  add("DAMAGETAKENBYCITIES", "Damage Taken by Cities", "Military");
  add("UNITSDAMAGEHEALED", "Damage Healed", "Military");

  // Tiles & workers
  add("NUMBEROFWORKERS", "Workers", "Tiles & Workers");
  add("IMPROVEDTILES", "Improved Tiles", "Tiles & Workers");
  add("WORKEDTILES", "Worked Tiles", "Tiles & Workers");
  add("NUMREVEALEDTILES", "Tiles Revealed", "Tiles & Workers");
  add("TOTALCHOPS", "Total Chops", "Tiles & Workers");
  add("WORKERSFROMBULLING", "Workers from Bullying", "Tiles & Workers");

  // Great people (born / bought / total for each type)
  var gp = [
    ["SCIENTISTS", "Scientists"],
    ["ENGINEERS", "Engineers"],
    ["MERCHANTS", "Merchants"],
    ["WRITERS", "Writers"],
    ["ARTISTS", "Artists"],
    ["MUSICIANS", "Musicians"],
    ["GENERALS", "Generals"],
    ["ADMIRALS", "Admirals"],
    ["PROPHETS", "Prophets"],
  ];
  _.each(gp, function (p) {
    add("NUMOFBORN" + p[0], p[1] + " (Born)", "Great People");
    add("NUMOFBOUGHT" + p[0], p[1] + " (Bought)", "Great People");
    add("TOTALNUMOF" + p[0], p[1] + " (Total)", "Great People");
  });

  // Misc / diplomacy / wonders
  add("NUMBUILTWONDERS", "Wonders Built", "Misc");
  add("LOSTHAMMERSFROMLOSTWONDERS", "Hammers Lost (Wonders)", "Misc");
  add("NUMDELEGATES", "Delegates", "Misc");
  add("NUMSTOLENSCIENCE", "Science Stolen", "Misc");
  add("TURNSSTAGNATED", "Turns Stagnated", "Misc");
  add("NUMTIMESOPENEDDEMOGRAPHICS", "Demographics Opened", "Misc");

  return c;
})();

// Escape user-facing strings (civ names) before injecting into tooltip HTML.
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Compact large numbers (1234 -> 1.2k, 1500000 -> 1.5M).
function formatNumber(v) {
  var abs = Math.abs(v);
  if (abs >= 1e6) return (v / 1e6).toFixed(1).replace(/\.0$/, "") + "M";
  if (abs >= 1e3) return (v / 1e3).toFixed(1).replace(/\.0$/, "") + "k";
  return "" + Math.round(v);
}

// Generate up to `count` evenly-spaced, human-friendly tick values spanning
// [min, max].
function niceTicks(min, max, count) {
  var range = niceNum(max - min, false);
  var step = niceNum(range / Math.max(count - 1, 1), true);
  var start = Math.ceil(min / step) * step;
  var end = Math.floor(max / step) * step;
  var ticks = [];
  for (var v = start; v <= end + step * 0.5; v += step) {
    ticks.push(v);
  }
  return ticks;
}

function niceNum(range, round) {
  if (range === 0) return 1;
  var exponent = Math.floor(Math.log10(range));
  var fraction = range / Math.pow(10, exponent);
  var niceFraction;

  if (round) {
    if (fraction < 1.5) niceFraction = 1;
    else if (fraction < 3) niceFraction = 2;
    else if (fraction < 7) niceFraction = 5;
    else niceFraction = 10;
  } else {
    if (fraction <= 1) niceFraction = 1;
    else if (fraction <= 2) niceFraction = 2;
    else if (fraction <= 5) niceFraction = 5;
    else niceFraction = 10;
  }

  return niceFraction * Math.pow(10, exponent);
}
