/* Idea tags and the offline auto-tagger.
 * Each tag has words that, found in a caption, hashtag or note, put a save under it.
 * Also used as search synonyms: searching "mindset" finds everything tagged quotes. */
(function () {
  "use strict";

  var DEFAULT_TAGS = [
    { name: "trending", words: ["trend", "trending", "viral", "challenge", "use this audio", "use this sound", "fyp", "foryou", "template", "capcut template", "blowing up", "everyone is doing"] },
    { name: "quotes", words: ["quote", "quotes", "mindset", "mental", "mentalhealth", "motivation", "motivational", "healing", "anxiety", "growth", "philosophy", "stoic", "stoicism", "wisdom", "reminder", "affirmation", "lesson", "therapy", "self love", "selflove", "discipline", "purpose", "perspective", "journal", "poem", "poetry", "words"] },
    { name: "color grading", words: ["color grade", "colour grade", "color grading", "colour grading", "grading", "colorgrade", "colorgrading", "lut", "luts", "davinci", "resolve", "teal and orange", "film look", "filmlook", "kodak", "portra", "cinestill", "fuji", "film emulation", "color palette", "colour palette", "palette", "tones", "preset", "presets", "lightroom", "contrast", "skin tones", "colorist"] },
    { name: "poses", words: ["pose", "poses", "posing", "poseideas", "how to pose", "posing guide", "model", "modeling", "portrait", "portraits", "couple", "couples", "photoshoot", "photo shoot", "headshot", "grad photos", "graduation"] },
    { name: "lighting", words: ["lighting", "light setup", "softbox", "golden hour", "goldenhour", "blue hour", "rembrandt", "practical", "practicals", "flash", "strobe", "shadow", "shadows", "silhouette", "neon", "backlight", "rim light", "key light", "gel", "gels"] },
    { name: "cinematography", words: ["cinematic", "cinematography", "cinematographer", "dop", "shot list", "shotlist", "dolly", "gimbal", "handheld", "lens", "anamorphic", "framing", "composition", "blocking", "b-roll", "broll", "camera move", "drone", "fpv", "35mm", "16mm", "aspect ratio", "wide shot", "close up", "closeup", "pov", "tracking shot", "one take", "oner"] },
    { name: "editing", words: ["edit", "editing", "transition", "transitions", "premiere", "after effects", "capcut", "final cut", "sound design", "vfx", "speed ramp", "jump cut", "match cut", "j cut", "l cut", "motion graphics", "titles", "typography", "kinetic"] },
    { name: "story", words: ["story", "storytelling", "script", "screenplay", "screenwriting", "writing", "short film", "shortfilm", "director", "directing", "scene", "character", "dialogue", "plot", "monologue", "film idea", "concept", "narrative", "film school", "filmmaking", "filmmaker"] },
    { name: "music", words: ["song", "music", "audio", "soundtrack", "score", "beat", "playlist", "album", "lyrics", "track"] },
    { name: "style", words: ["outfit", "fashion", "styling", "wardrobe", "fit check", "ootd", "streetwear", "makeup", "hair", "costume"] },
    { name: "locations", words: ["location", "locations", "spot", "travel", "city", "rooftop", "beach", "studio", "set design", "production design", "interior", "architecture"] }
  ];

  function norm(s) {
    return (s || "").toLowerCase().replace(/[_]+/g, " ");
  }

  function hashtags(text) {
    var out = [];
    (text || "").replace(/#([\p{L}\p{N}_]+)/gu, function (_, h) {
      out.push(h.toLowerCase());
      return _;
    });
    return out;
  }

  // Whole-word-ish match so "lut" doesn't fire on "solution".
  function hasWord(hay, word) {
    var i = hay.indexOf(word);
    while (i !== -1) {
      var before = i === 0 ? " " : hay.charAt(i - 1);
      var after = hay.charAt(i + word.length) || " ";
      if (!/[\p{L}\p{N}]/u.test(before) && !/[\p{L}\p{N}]/u.test(after)) return true;
      i = hay.indexOf(word, i + 1);
    }
    return false;
  }

  function autoTags(item, tags) {
    var hay = " " + norm([item.caption, item.notes, item.author].join(" ")) + " ";
    var tagHay = " " + hashtags(item.caption).join(" ") + " ";
    var found = [];
    tags.forEach(function (t) {
      var words = t.words && t.words.length ? t.words : [t.name];
      for (var i = 0; i < words.length; i++) {
        var w = norm(words[i]);
        if (hasWord(hay, w) || hasWord(tagHay, w.replace(/ /g, ""))) {
          found.push(t.name);
          break;
        }
      }
    });
    return found;
  }

  window.INSPO_TAGS = {
    DEFAULT_TAGS: DEFAULT_TAGS,
    autoTags: autoTags,
    hashtags: hashtags,
    hasWord: hasWord,
    norm: norm
  };
})();
