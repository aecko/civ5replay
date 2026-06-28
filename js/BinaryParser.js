var BinaryParser = function (file, size) {
  this.view = new jDataView(file, 0, size, false);

  return this;
};

BinaryParser.prototype.parseItem = function (itemConfig, includeJunk) {
  if (typeof itemConfig === "string") {
    itemConfig = { type: itemConfig };
  }

  if (typeof itemConfig == "function") {
    itemConfig.bind(this)();
  }

  switch (itemConfig.type) {
    case "byte":
      return this.getBytes(itemConfig.length);
    case "str":
      return this.getString(itemConfig.length);
    case "varstr":
      return this.getVarString();
    case "int32":
      return this.getInt32();
    case "int16":
      return this.getInt16();
    case "int8":
      return this.getInt8();
    case "until":
      return this.getUntil(itemConfig.value);
    case "tell":
      return this.tell();
    case "array":
      return this.getArray(itemConfig.items, includeJunk);

    default:
      break;
  }
};

BinaryParser.prototype.parseItems = function (itemConfigs, includeJunk) {
  if (itemConfigs.type == "array") {
    return this.parseItem(itemConfigs, includeJunk);
  }

  // Takes dictionary of configs
  var data = {};

  _.each(itemConfigs, (type, key) => {
    var value = this.parseItem(type, includeJunk);

    // Bail if we don't want to include junk data
    if (key.startsWith("_") && includeJunk === false) {
      return;
    }

    data[key] = value;
  });

  return data;
};

// Like parseItems, but logs the byte offset and parsed value of every
// top-level field. If a field throws (e.g. running off the end of the file
// because the replay format differs), it prints the full trace plus a hex
// dump around the failure point so the divergent field can be identified.
BinaryParser.prototype.parseItemsTraced = function (itemConfigs, includeJunk) {
  var data = {};
  var trace = [];
  var keys = Object.keys(itemConfigs);

  for (var i = 0; i < keys.length; i++) {
    var key = keys[i];
    var type = itemConfigs[key];
    var start = this.tell();

    try {
      var value = this.parseItem(type, includeJunk);
      var end = this.tell();

      trace.push({
        field: key,
        start: start,
        end: end,
        length: end - start,
        value: this.summarizeValue(value),
      });

      if (!(key.startsWith("_") && includeJunk === false)) {
        data[key] = value;
      }
    } catch (err) {
      console.group("%cReplay parse FAILED", "color:#f55;font-weight:bold");
      console.error(
        'Failed while parsing field: "' +
          key +
          '" (field #' +
          (i + 1) +
          " of " +
          keys.length +
          ")",
      );
      console.error(
        "Cursor was at byte offset " +
          start +
          " of " +
          this.view.byteLength +
          " total bytes.",
      );
      console.error(err);
      console.log("Successfully parsed fields before the failure:");
      console.table(trace);
      console.log("Hex dump around the failure offset:");
      console.log(this.hexDump(start, 64));

      // If the failing field is an array, drill into the exact element /
      // sub-field whose layout diverges from what we expect.
      var failCfg = typeof type === "string" ? { type: type } : type;
      if (failCfg && failCfg.type === "array") {
        try {
          this.traceArrayFailure(failCfg, start);
        } catch (drillErr) {
          console.error("(drill-down trace itself failed:", drillErr, ")");
        }
      }

      console.groupEnd();

      err.replayField = key;
      err.replayOffset = start;
      err.replayTrace = trace;
      throw err;
    }
  }

  console.group("%cReplay parsed successfully", "color:#5c5;font-weight:bold");
  console.table(trace);
  console.groupEnd();

  return data;
};

// Re-parse an array element-by-element to find the exact element whose layout
// diverges, then trace that element field-by-field. Used by parseItemsTraced
// when a top-level array (e.g. `events`) fails.
BinaryParser.prototype.traceArrayFailure = function (arrayConfig, startOffset) {
  this.view.seek(startOffset);
  var length = this.getInt32();
  var itemConfig = arrayConfig.items;
  var recent = [];

  console.group("%cDrilling into failing array", "color:#fa0;font-weight:bold");
  console.log(
    "Array declares " +
      length +
      " elements, first element at offset " +
      this.tell(),
  );

  for (var i = 0; i < length; i++) {
    var recStart = this.tell();

    try {
      var rec = this.parseItems(itemConfig, false);
      var row = { index: i, start: recStart, end: this.tell() };
      _.assign(row, this.shallowSummary(rec));
      recent.push(row);
      if (recent.length > 10) {
        recent.shift();
      }
    } catch (e) {
      console.group(
        "%cElement #" + i + " FAILED at offset " + recStart,
        "color:#f55;font-weight:bold",
      );
      console.log("Last good elements (most recent at bottom):");
      console.table(recent);
      console.log("Field-by-field trace of the failing element #" + i + ":");
      this.view.seek(recStart);
      try {
        this.traceDictFields(itemConfig);
      } catch (e2) {}
      console.log("Hex dump at failing element:");
      console.log(this.hexDump(recStart, 128));
      console.groupEnd();
      console.groupEnd();
      return;
    }
  }

  console.log(
    "All " +
      length +
      " elements parsed without error during drill-down (unexpected).",
  );
  console.groupEnd();
};

// Parse each field of a dict config in order, logging offset + value, and
// pinpoint the field that throws (printing the bad length it tried to read).
BinaryParser.prototype.traceDictFields = function (dictConfig) {
  var keys = Object.keys(dictConfig);

  for (var i = 0; i < keys.length; i++) {
    var key = keys[i];
    var cfg = dictConfig[key];
    var start = this.tell();

    try {
      var value = this.parseItem(cfg, false);
      console.log(
        "  " +
          key +
          " @ " +
          start +
          " (" +
          (this.tell() - start) +
          "b) = " +
          this.summarizeValue(value),
      );
    } catch (e) {
      console.error("  " + key + " @ " + start + " FAILED: " + e.message);
      this.view.seek(start);
      try {
        var asLen = this.getInt32();
        console.error(
          "    the int32 at this offset (interpreted as a length) = " +
            asLen +
            " (0x" +
            (asLen >>> 0).toString(16) +
            ") — clearly wrong, so a previous field consumed the wrong number of bytes.",
        );
      } catch (e3) {}
      throw e;
    }
  }
};

// Flatten a parsed record into primitive-only fields for console.table.
BinaryParser.prototype.shallowSummary = function (rec) {
  var out = {};
  _.each(rec, function (v, k) {
    if (_.isArray(v)) {
      out[k] = "arr[" + v.length + "]";
    } else if (typeof v === "string") {
      out[k] = v.length > 24 ? v.slice(0, 24) + "…" : v;
    } else {
      out[k] = v;
    }
  });
  return out;
};

// Produce a short, console-friendly summary of a parsed value.
BinaryParser.prototype.summarizeValue = function (value) {
  if (_.isArray(value)) {
    return "[array, length " + value.length + "]";
  }
  if (typeof value === "string") {
    return value.length > 60
      ? JSON.stringify(value.slice(0, 60)) + "…"
      : JSON.stringify(value);
  }
  return value;
};

// Return a hex + ASCII dump of `length` bytes starting `before` bytes prior to
// `offset`, with a marker at the offset itself.
BinaryParser.prototype.hexDump = function (offset, length) {
  var before = Math.min(16, offset);
  var start = offset - before;
  var total = this.view.byteLength;
  var count = Math.min(length, total - start);

  var bytes = this.view.getBytes(count, start);

  var lines = [];
  for (var i = 0; i < bytes.length; i += 16) {
    var addr = (start + i).toString(16).padStart(8, "0");
    var hex = "";
    var ascii = "";

    for (var j = 0; j < 16; j++) {
      var idx = i + j;
      if (idx < bytes.length) {
        var b = bytes[idx] & 0xff;
        var absIdx = start + idx;
        var marker = absIdx === offset ? ">" : " ";
        hex += marker + b.toString(16).padStart(2, "0");
        ascii += b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : ".";
      } else {
        hex += "   ";
      }
    }

    lines.push(addr + "  " + hex + "  |" + ascii + "|");
  }

  return lines.join("\n");
};

BinaryParser.prototype.tell = function () {
  return this.view.tell();
};

BinaryParser.prototype.getBytes = function (length) {
  return this.view.getBytes(length);
};

BinaryParser.prototype.getString = function (length) {
  return this.view.getString(length);
};

BinaryParser.prototype.getInt32 = function () {
  return this.view.getInt32(this.tell(), true);
};

BinaryParser.prototype.getInt16 = function () {
  return this.view.getInt16(this.tell(), true);
};

BinaryParser.prototype.getInt8 = function () {
  return this.view.getInt8(this.tell(), true);
};

BinaryParser.prototype.getUntil = function (test) {
  var result = [];
  var val = null;

  do {
    val = this.getInt8();
    result.push(val);
  } while (val != test);

  return result;
};

BinaryParser.prototype.getVarString = function () {
  // Variable-length string - uses first four bytes to specify length
  var length = this.getInt32();
  var value = this.getString(length);
  return value;
};

BinaryParser.prototype.getArray = function (config, includeJunk) {
  var length = this.getInt32();
  var records = [];

  for (var i = 0; i < length; i++) {
    var record = {};

    if (typeof config == "function") {
      record = config(i, includeJunk);
    } else if (typeof config == "object") {
      record = this.parseItems(config, includeJunk);
    }

    records.push(record);
  }

  return records;
};
