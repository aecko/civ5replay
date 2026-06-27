window.ReplayViewer = function () {
  this.init();
  return this;
};

ReplayViewer.prototype.init = function () {
  this.map = new Map();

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

  return false;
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
