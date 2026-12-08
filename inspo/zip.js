/* Minimal ZIP reader for Instagram data exports.
 * Reads the central directory with File.slice (so a big export is not loaded
 * into memory) and inflates only the entries we ask for, using the browser's
 * built-in DecompressionStream. Handles ZIP64 sizes and offsets. */
(function () {
  "use strict";

  function readBytes(file, start, end) {
    return file.slice(start, end).arrayBuffer().then(function (b) { return new DataView(b); });
  }

  function findEOCD(file) {
    var tail = Math.min(file.size, 65557);
    return readBytes(file, file.size - tail, file.size).then(function (dv) {
      for (var i = dv.byteLength - 22; i >= 0; i--) {
        if (dv.getUint32(i, true) === 0x06054b50) {
          return { dv: dv, at: i, base: file.size - tail };
        }
      }
      throw new Error("This file isn't a ZIP the app can read.");
    });
  }

  function u64(dv, at) {
    return dv.getUint32(at, true) + dv.getUint32(at + 4, true) * 4294967296;
  }

  function list(file) {
    return findEOCD(file).then(function (e) {
      var dv = e.dv, at = e.at;
      var count = dv.getUint16(at + 10, true);
      var cdSize = dv.getUint32(at + 12, true);
      var cdOff = dv.getUint32(at + 16, true);
      var zip64 = cdOff === 0xffffffff || count === 0xffff;
      var p = Promise.resolve();
      if (zip64) {
        // ZIP64 locator sits 20 bytes before the EOCD.
        var locAt = at - 20;
        if (locAt >= 0 && dv.getUint32(locAt, true) === 0x07064b50) {
          var recOff = u64(dv, locAt + 8);
          p = readBytes(file, recOff, recOff + 56).then(function (r) {
            count = u64(r, 32);
            cdSize = u64(r, 40);
            cdOff = u64(r, 48);
          });
        }
      }
      return p.then(function () { return readBytes(file, cdOff, cdOff + cdSize); }).then(function (cd) {
        var entries = [];
        var o = 0;
        var dec = new TextDecoder();
        for (var n = 0; n < count && o < cd.byteLength; n++) {
          if (cd.getUint32(o, true) !== 0x02014b50) break;
          var method = cd.getUint16(o + 10, true);
          var csize = cd.getUint32(o + 20, true);
          var usize = cd.getUint32(o + 24, true);
          var nameLen = cd.getUint16(o + 28, true);
          var extraLen = cd.getUint16(o + 30, true);
          var commentLen = cd.getUint16(o + 32, true);
          var local = cd.getUint32(o + 42, true);
          var name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + o + 46, nameLen));
          // ZIP64 extra field
          var x = o + 46 + nameLen, xEnd = x + extraLen;
          while (x + 4 <= xEnd) {
            var id = cd.getUint16(x, true), len = cd.getUint16(x + 2, true);
            if (id === 0x0001) {
              var q = x + 4;
              if (usize === 0xffffffff) { usize = u64(cd, q); q += 8; }
              if (csize === 0xffffffff) { csize = u64(cd, q); q += 8; }
              if (local === 0xffffffff) { local = u64(cd, q); q += 8; }
            }
            x += 4 + len;
          }
          entries.push({ name: name, method: method, csize: csize, usize: usize, local: local });
          o += 46 + nameLen + extraLen + commentLen;
        }
        return entries;
      });
    });
  }

  function readText(file, entry) {
    return readBytes(file, entry.local, entry.local + 30).then(function (h) {
      var start = entry.local + 30 + h.getUint16(26, true) + h.getUint16(28, true);
      var blob = file.slice(start, start + entry.csize);
      if (entry.method === 0) return blob.text();
      if (entry.method !== 8) throw new Error("Unsupported compression in " + entry.name);
      if (typeof DecompressionStream === "undefined") {
        throw new Error("This browser can't unzip. Update iOS/Chrome, or unzip the file and pick the message_1.json files instead.");
      }
      var stream = blob.stream().pipeThrough(new DecompressionStream("deflate-raw"));
      return new Response(stream).text();
    });
  }

  window.INSPO_ZIP = { list: list, readText: readText };
})();
