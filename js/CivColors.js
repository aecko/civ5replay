// Replay files don't appear to include colors :-(
window.CIV_COLORS = {
	America:           {city: [255, 255, 255], territory: [ 31,  51, 120]},
	Arabia:            {city: [146, 221,   9], territory: [ 43,  87,  45]},
	Assyria:           {city: [255, 168,  12], territory: [255, 243, 173]},
	Austria:           {city: [255, 255, 255], territory: [234,   0,   0]},
	Babylon:           {city: [200, 248, 255], territory: [ 43,  81,  97]},
	Brazil:            {city: [ 41,  83,  44], territory: [149, 221,  10]},
	Byzantium:         {city: [ 60,   0, 108], territory: [113, 161, 232]},
	Carthage:          {city: [ 80,   0, 136], territory: [204, 204, 204]},
	China:             {city: [255, 255, 255], territory: [  0, 148,  82]},
	Denmark:           {city: [239, 231, 179], territory: [108,  42,  20]},
	Egypt:             {city: [ 82,   0, 208], territory: [255, 251,   3]},
	England:           {city: [255, 255, 255], territory: [108,   2,   0]},
	Ethiopia:          {city: [255,  45,  45], territory: [  1,  39,  14]},
	France:            {city: [235, 235, 138], territory: [ 65, 141, 253]},
	Germany:           {city: [ 36,  43,  32], territory: [179, 177, 184]},
	Greece:            {city: [ 65, 141, 253], territory: [255, 255, 255]},
	India:             {city: [255, 153,  49], territory: [ 18, 135,   6]},
	Indonesia:         {city: [158,  46,  28], territory: [110, 210, 217]},
	Japan:             {city: [184,   0,   0], territory: [255, 255, 255]},
	Korea:             {city: [255,   0,   0], territory: [ 26,  32,  96]},
	Mongolia:          {city: [255, 120,   0], territory: [ 81,   0,   8]},
	Morocco:           {city: [ 39, 178,  79], territory: [144,   2,   0]},
	Persia:            {city: [245, 230,  55], territory: [176,   7,   3]},
	Poland:            {city: [ 56,   0,   0], territory: [244,   5,   0]},
	Polynesia:         {city: [255, 255,  74], territory: [217,  88,   0]},
	Portugal:          {city: [  3,  20, 124], territory: [255, 255, 255]},
	Rome:              {city: [239, 198,   0], territory: [ 70,   0, 118]},
	Russia:            {city: [  0,   0,   0], territory: [238, 238, 238]},
	Siam:              {city: [176,   7,   3], territory: [245, 230,  55]},
	Songhai:           {city: [ 90,   0,   9], territory: [213, 145,  19]},
	Spain:             {city: [244, 168, 168], territory: [ 83,  26,  26]},
	Sweden:            {city: [248, 246,   2], territory: [  7,   7, 165]},
	Venice:            {city: [255, 254, 215], territory: [102,  33, 161]},
	'The Aztecs':      {city: [136, 238, 212], territory: [161,  57,  34]},
	'The Celts':       {city: [147, 169, 255], territory: [ 21,  91,  62]},
	'The Huns':        {city: [ 69,   0,   3], territory: [179, 177, 163]},
	'The Inca':        {city: [  6, 159, 119], territory: [255, 184,  33]},
	'The Iroquois':    {city: [251, 201, 129], territory: [ 65,  86,  86]},
	'The Maya':        {city: [ 23,  62,  65], territory: [197, 140,  98]},
	'The Netherlands': {city: [255, 255, 255], territory: [255, 143,   0]},
	'The Ottomans':    {city: [ 18,  82,  30], territory: [247, 248, 199]},
	'The Shoshone':    {city: [ 24, 239, 206], territory: [ 73,  58,  45]},
	'The Zulus':       {city: [106,  49,  24], territory: [255, 231, 213]}
}

// Convert an HSL color (h in [0,360), s/l in [0,1]) to an [r, g, b] array.
function hslToRgb(h, s, l) {
	h = ((h % 360) + 360) % 360
	var c = (1 - Math.abs(2 * l - 1)) * s
	var x = c * (1 - Math.abs(((h / 60) % 2) - 1))
	var m = l - c / 2
	var r = 0, g = 0, b = 0

	if      (h <  60) { r = c; g = x; b = 0 }
	else if (h < 120) { r = x; g = c; b = 0 }
	else if (h < 180) { r = 0; g = c; b = x }
	else if (h < 240) { r = 0; g = x; b = c }
	else if (h < 300) { r = x; g = 0; b = c }
	else              { r = c; g = 0; b = x }

	return [
		Math.round((r + m) * 255),
		Math.round((g + m) * 255),
		Math.round((b + m) * 255)
	]
}

// City-states in LekMod/LekMap replays use their city name as the "leader",
// so the leader and civ name are identical (e.g. leader "Bangkok" / name
// "Bangkok"). Major civs always have a distinct leader (e.g. leader
// "Charlemagne" / name "Franks", or leader "Owain Glyndwr" / name "Wales").
//
// NOTE: do NOT also compare longName here. Some major civs have a short civ
// name equal to their long name (e.g. Wales: longName "Wales" === name
// "Wales"), which would wrongly flag them as city-states and collapse the
// colour spacing.
function isCityStateCiv(civ) {
	if (!civ) {return false}
	var leader = (civ.leader || '').trim()
	var name   = (civ.name   || '').trim()
	return leader !== '' && leader === name
}

// Build a per-replay color lookup keyed by civ name. Each major civ gets a
// random, visually-distinct colour; city-states get a black territory with a
// white city dot.
window.buildCivColorMap = function(civs) {
	var map = {}
	if (!civs) {return map}

	// Generate random, well-separated hues for the major civs. We shuffle a set
	// of evenly-spaced hues and jitter them so colours are random each load but
	// still easy to tell apart (no two majors end up near-identical).
	var majors = _.filter(civs, function(c) { return !isCityStateCiv(c) })
	var hues = []
	for (var h = 0; h < majors.length; h++) {
		hues.push((360 / Math.max(majors.length, 1)) * h)
	}
	hues = _.shuffle(hues)

	var majorIndex = 0

	_.each(civs, function(civ) {
		if (!civ || !civ.name) {return}

		if (isCityStateCiv(civ)) {
			// City-states: black territory, white city dot.
			map[civ.name] = {
				territory:   [0, 0, 0],
				city:        [255, 255, 255],
				isCityState: true
			}
			return
		}

		// Major civ: random colour (jittered hue + randomised saturation /
		// lightness within pleasant ranges).
		var hue        = (hues[majorIndex] + (Math.random() * 24 - 12) + 360) % 360
		var saturation = 0.55 + Math.random() * 0.30 // 0.55 - 0.85
		var lightness  = 0.40 + Math.random() * 0.18 // 0.40 - 0.58
		var territory  = hslToRgb(hue, saturation, lightness)
		// City dot: a light tint of the same hue so cities stand out on the
		// territory colour.
		var city       = hslToRgb(hue, Math.min(saturation + 0.1, 1), 0.85)

		map[civ.name] = {territory: territory, city: city, isCityState: false}
		majorIndex++
	})

	if (window.console && console.table) {
		var summary = _.map(civs, function(c) {
			var e = map[c.name] || {}
			return {
				name:      c.name,
				leader:    c.leader,
				kind:      e.isCityState ? 'city-state' : 'major',
				territory: JSON.stringify(e.territory),
				city:      JSON.stringify(e.city)
			}
		})
		console.log('%cCiv colour map', 'color:#5af;font-weight:bold')
		console.table(summary)
	}

	return map
}
























































































