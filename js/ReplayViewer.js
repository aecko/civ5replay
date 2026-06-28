window.ReplayViewer = function () {
  this.init();
  return this;
};

ReplayViewer.prototype.init = function () {
  this.map = new Map();

  // Charts overlay controls (data is wired up once a replay loads).
  $("#chartsToggle").on("click", () => this.toggleCharts());
  $("#charts-close").on("click", () => this.hideCharts());
  $(document).on("keydown", (e) => {
    if (e.keyCode === 27) {
      this.hideCharts();
    }
  });

  // Export the full game (start -> end) as an animated GIF.
  $("#exportGif").on("click", () => this.exportGif());

  // Support file drag-and-drop
  $("body").fileReaderJS({
    readAsDefault: "ArrayBuffer",
    on: {
      loadend: (e, file) => {
        if (!e.target || !e.target.result || e.target.result === "error") {
          this.showError(
            "Could not read the file. Please try dragging it in again.",
          );
          return;
        }

        try {
          this.process(e.target.result, file.size);
        } catch (err) {
          console.error("Failed to parse replay file:", err);

          var where =
            err && err.replayField
              ? 'Parsing stopped at field "' +
                err.replayField +
                '" (byte offset ' +
                err.replayOffset +
                ").\n\n"
              : "";

          this.showError(
            "Sorry, this replay file could not be parsed.\n\n" +
              where +
              (err && err.message ? err.message : err) +
              "\n\n" +
              "This looks like a modded replay (e.g. LekMod/LekMap) whose format " +
              "differs from vanilla Civ 5. Open the browser console (F12) and copy " +
              "the trace table + hex dump so the parser can be adapted.",
          );
        }
      },
      error: (e, file) => {
        console.error("FileReader error for", file && file.name, e);
        this.showError("The browser failed to read the dropped file.");
      },
    },
  });

  this.file = getParameterByName("file");
  this.turn = getParameterByName("turn");

  if (this.file) {
    this.loadFromDropbox(this.file);
  }

  function getParameterByName(name) {
    // Thanks StackOverflow!
    name = name.replace(/[\[]/, "\\[").replace(/[\]]/, "\\]");
    var regex = new RegExp("[\\?&]" + name + "=([^&#]*)");
    var results = regex.exec(location.search);
    return results === null
      ? ""
      : decodeURIComponent(results[1].replace(/\+/g, " "));
  }
};

ReplayViewer.prototype.loadFromDropbox = function (file) {
  // e.g. https://dl.dropboxusercontent.com/1/view/hrbho1q4dtro8pa/Ramesses%20II_0267%20AD-1987_42%20(9).Civ5Replay
  // file = 'hrbho1q4dtro8pa/Ramesses%20II_0267%20AD-1987_42%20(9).Civ5Replay'

  var self = this;
  var xhr = new XMLHttpRequest();

  xhr.open("GET", "https://dl.dropboxusercontent.com/1/view/" + file, true);
  xhr.responseType = "arraybuffer";

  xhr.onload = function (e) {
    self.process(this.response, e.total);
  };

  xhr.send();
};

ReplayViewer.prototype.process = function (data, length) {
  // Replay
  if (this.replay) {
    delete this.replay;
  }

  this.replay = new Replay(data, length);
  this.replay.process();

  // Event log
  if (this.eventLog) {
    $(".log-messages").empty();
    delete this.eventLog;
  }

  this.eventLog = new EventLog(this.replay.events);

  // Map
  _.each(this.map.layers, (layer) => {
    this.map.map.removeLayer(layer);
    delete layer;
  });

  _.each(this.map.controls, (control) => {
    this.map.map.removeControl(control);
    delete control;
  });

  this.map.initLayers(
    this.replay.tiles,
    this.replay.events,
    this.replay.civColors,
    this.replay.cityHistories,
  );

  this.controlBar = new ControlBar({
    start: this.replay.meta.startTurn,
    end: this.replay.meta.endTurn,
    initial: this.turn === "" ? this.replay.meta.startTurn : this.turn * 1,
    onChange: (turn) => {
      this.eventLog.renderTurn(turn);
      this.map.renderTurn(turn);
    },
  });

  // Stat charts
  if (this.charts) {
    delete this.charts;
  }

  this.charts = new Charts(this.replay);

  return false;
};

ReplayViewer.prototype.toggleCharts = function () {
  if (!this.charts) {
    return;
  }

  var $overlay = $("#charts-overlay");

  if ($overlay.hasClass("hidden")) {
    $overlay.removeClass("hidden");
    this.charts.render();
  } else {
    $overlay.addClass("hidden");
  }
};

ReplayViewer.prototype.hideCharts = function () {
  $("#charts-overlay").addClass("hidden");
};

ReplayViewer.prototype.exportGif = function () {
  if (!this.replay || !this.map || !this.map.layers) {
    this.showError("Load a replay first, then export a GIF.");
    return;
  }

  var self = this;
  var $btn = $("#exportGif");

  if ($btn.prop("disabled")) {
    return;
  }

  var originalHtml = $btn.html();
  $btn.prop("disabled", true);

  // Remember the turn the user was viewing so we can restore it afterwards.
  var savedTurn = this.controlBar ? this.controlBar.getTurn() : this.map.turn;

  function setLabel(text) {
    $btn.html('<i class="fa fa-spinner fa-spin"></i> ' + text);
  }

  setLabel("Preparing\u2026");

  var generator = new GifGenerator(this.map, {
    startTurn: this.replay.meta.startTurn,
    endTurn: this.replay.meta.endTurn,
  });

  generator
    .generate(function (phase, fraction) {
      var pct = Math.round((fraction || 0) * 100);
      setLabel((phase === "encoding" ? "Encoding " : "Rendering ") + pct + "%");
    })
    .then(function (blob) {
      var url = URL.createObjectURL(blob);
      var link = document.createElement("a");
      link.href = url;
      link.download = self.gifFileName();
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(function () {
        URL.revokeObjectURL(url);
      }, 4000);
    })
    .catch(function (err) {
      console.error("GIF export failed:", err);
      self.showError(
        "GIF export failed: " + (err && err.message ? err.message : err),
      );
    })
    .then(function () {
      $btn.prop("disabled", false).html(originalHtml);

      // Restore the live map to the turn the user was viewing.
      if (self.map && typeof savedTurn !== "undefined" && savedTurn !== "") {
        self.map.renderTurn(savedTurn);
      }
    });
};

ReplayViewer.prototype.gifFileName = function () {
  var meta = (this.replay && this.replay.meta) || {};
  var name = (meta.playerCiv || "civ5") + "_replay";
  return name.replace(/[^a-z0-9_\-]+/gi, "_") + ".gif";
};

ReplayViewer.prototype.showError = function (message) {
  var $existing = $("#replay-error");
  if ($existing.length) {
    $existing.remove();
  }

  var $error = $('<div id="replay-error"></div>')
    .css({
      position: "fixed",
      top: "20px",
      left: "50%",
      transform: "translateX(-50%)",
      maxWidth: "600px",
      zIndex: 100000,
      padding: "15px 20px",
      background: "#5c1a1a",
      color: "#fff",
      border: "1px solid #a33",
      borderRadius: "6px",
      whiteSpace: "pre-wrap",
      fontFamily: "sans-serif",
      boxShadow: "0 2px 12px rgba(0,0,0,0.5)",
    })
    .text(message);

  $("body").append($error);
};
