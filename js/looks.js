// Every look is a set of physical parameters. Arrays of three are (red-, green-, blue-sensitive layer): the red
// layer lies against the film base, the blue one faces the lens.

export const STOCKS = {
  tungsten800: {
    sens: [0.86, 0.12, 0.02, 0.10, 0.80, 0.10, 0.02, 0.14, 0.84], balance: [0.65, 1, 1.75], imageBalance: [0.85, 1, 1.2],
    latitude: 1.5, grains: [[0.6, 11, 1], [0.4, 5, 0.22]], layerGrain: [1, 0.8, 1.25], stack: 11, scan: 13, dmax: [2.3, 2.4, 2.6],
    scatter: [9, 5, 2], base: 130, index: 1.5, bounce: 0.30, haloLayers: [1, 0.2, 0.02], haloThrough: [0.55, 0.15, 0.03],
    dyes: [1, 0.08, 0.02, 0.18, 1, 0.10, 0.04, 0.28, 1], mask: [0.25, 0.65, 0.95], paper: 0.36, paperMax: 2.2, sat: 1, black: 0.006, neutral: 0.90,
  },
  daylight400: {
    sens: [0.88, 0.10, 0.02, 0.08, 0.84, 0.08, 0.02, 0.12, 0.86], balance: [1, 1, 1], imageBalance: [1.04, 1, 0.94],
    latitude: 1.7, grains: [[0.55, 8, 1], [0.45, 4, 0.25]], layerGrain: [1, 0.85, 1.2], stack: 8, scan: 11, dmax: [2.2, 2.3, 2.5],
    scatter: [7, 4, 1.5], base: 125, index: 1.5, bounce: 0.012, haloLayers: [1, 0.2, 0.02], haloThrough: [0.55, 0.15, 0.03],
    dyes: [1, 0.10, 0.03, 0.20, 1, 0.12, 0.05, 0.30, 1], mask: [0.25, 0.65, 0.95], paper: 0.31, paperMax: 2.2, sat: 0.95, black: 0.006, neutral: 0.95,
  },
  bw400: {
    mono: true, sens: [0.30, 0.59, 0.11, 0.30, 0.59, 0.11, 0.30, 0.59, 0.11], balance: [1, 1, 1], imageBalance: [1, 1, 1],
    latitude: 1.4, grains: [[0.6, 12, 1], [0.4, 6, 0.25]], layerGrain: [1, 1, 1], stack: 6, scan: 12, dmax: [2.6, 2.6, 2.6],
    scatter: [6, 6, 6], base: 130, index: 1.5, bounce: 0.06, haloLayers: [1, 1, 1], haloThrough: [0.35, 0.30, 0.15],
    dyes: [1, 0, 0, 0, 1, 0, 0, 0, 1], mask: [0.10, 0.10, 0.10], paper: 0.28, paperMax: 2.2, sat: 1, black: 0.005, neutral: 1,
  },
  slide100: {
    slide: true, sens: [0.90, 0.08, 0.02, 0.06, 0.88, 0.06, 0.02, 0.10, 0.88], balance: [1, 1, 1], imageBalance: [1, 1, 1],
    latitude: 0.95, grains: [[0.65, 6, 1], [0.35, 3.5, 0.30]], layerGrain: [1, 0.85, 1.15], stack: 12, scan: 9, dmax: [3.2, 3.3, 3.4],
    scatter: [6, 3.5, 1.5], base: 130, index: 1.5, bounce: 0.012, haloLayers: [1, 0.2, 0.02], haloThrough: [0.55, 0.15, 0.03],
    dyes: [1, 0.06, 0.02, 0.12, 1, 0.08, 0.03, 0.20, 1], mask: [0.08, 0.08, 0.08], paper: 0.31, paperMax: 2.2, sat: 1.05, black: 0.004, neutral: 0.92,
  },
};

export const LOOKS = [
  { id: 'tungsten', name: 'Tungsten 800', stock: 'tungsten800', process: 'negative', lens: 'plain',
    short: 'Night film with red halos',
    does: ['Colour is fixed for 3200 K lamp light, so lamps print near white and daylight or cool LEDs print blue.',
      'There is no light-absorbing layer behind the film. Bright light goes through, bounces off the back of the plastic and returns about a quarter millimetre away, reaching the red layer first. That is the red halo.',
      'Big, fast grains catch dim light, and you see them in the shadows.'] },
  { id: 'daylight', name: 'Daylight 400', stock: 'daylight400', process: 'negative', lens: 'plain',
    short: 'Colour print film, no halos',
    does: ['Colour is fixed for midday sun, so lamp light prints orange.',
      'An absorbing layer behind the film soaks up almost all the light that gets through: the same model as Tungsten 800 with the bounce cut from 30% to about 1%.',
      'Finer grain and a longer, softer exposure curve.'] },
  { id: 'mono', name: 'Black and white 400', stock: 'bw400', process: 'negative', lens: 'plain',
    short: 'One layer, silver grain',
    does: ['One layer that responds to red, green and blue light at 30, 59 and 11%.', 'Coarse grain, and a slight glow around lights from the bounce off the base. With one layer the glow has no colour.'] },
  { id: 'slide', name: 'Slide 100', stock: 'slide100', process: 'reversal', lens: 'plain',
    short: 'Contrasty, saturated positive',
    does: ['Developed twice. The first developer uses up the exposed grains, then dye forms in whatever is left, which gives a positive with no print step.',
      'The curve is steep: highlights go clear and shadows go black within a few stops, and colours separate harder.', 'Very fine grain.'] },
  { id: 'cross', name: 'Slide film, print chemistry', stock: 'slide100', process: 'negative', lens: 'plain', neutral: 0.85,
    short: 'The wrong developer, on purpose',
    does: ['Slide film developed as if it were print film. Its steep curve makes a harsh negative.', 'Print film has an orange mask that the printer corrects for. Slide film has none, so the correction itself becomes a colour cast.'] },
  { id: 'negslide', name: 'Print film, slide chemistry', stock: 'daylight400', process: 'reversal', lens: 'plain', neutral: 0.45,
    short: 'Flat, with the orange mask left in',
    does: ['Print film developed as a slide. Its gentle curve makes a flat positive.', 'The orange mask that normally gets printed away stays in the picture.'] },
  { id: 'redscale', name: 'Loaded backwards', stock: 'daylight400', process: 'negative', lens: 'plain', neutral: 0.25, backwards: true, ev: 2,
    short: 'Shot through the back of the film',
    does: ['The film is flipped, so light goes through the base and meets the red layer first. Little green and almost no blue reaches the layers behind it.', 'Exposure is raised two stops to make up for what the film itself absorbs.'] },
  { id: 'instant', name: 'Instant print', medium: 'instant', process: 'instant', lens: 'plastic',
    short: 'Develops in your hand',
    does: ['Rollers spread a layer of chemistry across the frame. Where the film saw light, developing silver traps the dye. Where it did not, the dye drifts up to the surface, spreading sideways as it goes, which is why instant prints look soft.',
      'Every reaction speeds up with heat at its own rate, so cold prints come out faint and green, and hot ones faded and pink.', 'The picture appears out of blue as a light-blocking dye clears.'] },
];

// Instant film: three light-sensitive layers, each with its own dye underneath, and the chemistry that moves them.
export const INSTANT = {
  sens: [0.86, 0.12, 0.02, 0.10, 0.80, 0.10, 0.02, 0.14, 0.84], latitude: 1, blackDensity: 1.9,
  dyes: [1, 0.12, 0.04, 0.22, 1, 0.12, 0.06, 0.32, 1],
  rise: [1 / 5, 1 / 3.5, 1 / 2], trap: 30,                              // per minute at 20 C: dye drifting up, and how much faster it is trapped
  energyTrap: [35e3, 35e3, 35e3], energyRise: [45e3, 65e3, 40e3],       // J/mol: how strongly each reaction depends on temperature
  fog: [0.012, 0.006, 0.002], energyFog: 95e3,
  veil: 1.2, veilMinutes: 1.5, energyVeil: 60e3, veilColour: [1, 0.8, 0.25],
  white: [0.90, 0.89, 0.86], spread: [45, 35, 25], imageMM: 79, borderMM: 5,
  reach: 1.06, edgeMM: 2, edgeLoss: 0.12, gapVar: 0.03, fingerMM: 0.8, rollerMM: 25,
  bare: [0.28, 0.19, 0.12], frame: [0.93, 0.92, 0.89],
};

export const LENSES = {
  plain: { name: 'Modern', about: 'A little darkening toward the corners, nothing else.', vignette: 0.30 },
  uncoated: { name: 'Old, uncoated', about: 'Each bare glass surface reflects 4% of the light. Pairs of reflections make faint upside-down copies of bright lights, and the rest lifts the blacks as haze.', reflect: 0.04, tint: [1, 1, 1], surfaces: 6, fringe: 0.0012, soft: 10, vignette: 0.45 },
  coated: { name: 'Single-coated', about: 'One coating cuts reflections to about 1.3%, least in green, so what is left of the ghosts is magenta.', reflect: 0.013, tint: [1.35, 0.55, 1.25], surfaces: 8, fringe: 0.0006, soft: 5, vignette: 0.30 },
  star: { name: 'Small aperture', about: 'Light bends around the straight aperture blades and spreads into spikes. They grow as the opening gets smaller.', reflect: 0.003, tint: [0.9, 1.1, 1], surfaces: 12, fnum: 16, blades: 6, vignette: 0.15 },
  mist: { name: 'Diffusion filter', about: 'Fine particles in front of the lens scatter part of the light over a wide area.', reflect: 0.003, tint: [0.9, 1.1, 1], surfaces: 12, mist: 0.22, vignette: 0.20 },
  plastic: { name: 'Plastic', about: 'One moulded element: soft, with colour fringes and dark corners.', reflect: 0.013, tint: [1.35, 0.55, 1.25], surfaces: 4, fringe: 0.002, soft: 60, vignette: 0.50 },
};

// Long side of the frame in millimetres. Smaller film is enlarged more, so grain and halos get bigger.
export const FORMATS = { cine8: { name: '8 mm movie', mm: 5.8 }, half: { name: 'Half frame', mm: 24 }, full: { name: '35 mm', mm: 36 }, medium: { name: 'Medium format', mm: 70 } };

export const DEFAULTS = { ev: 0, lens: null, fnum: 16, blades: 6, mist: 0.22, format: 'full', push: 0, age: 0, leak: 0, leakEdge: 'right', bounce: null, grain: 1, cast: null, temp: 20, minutes: 15, dirt: 0, shift: 0, border: true };

// Camera tubes. Charge is in units where 1 = a normally exposed white.
export const TUBES = [
  { id: 'fresh', name: 'Fresh tube', short: 'Short magenta trails',
    does: ['Light builds up an electric charge on a plate, and a beam reads it off line by line, top to bottom, 30 times a second.', 'The beam never takes all the charge. What is left shows up in later frames as a trail. Blue and red clear slowest, so trails turn magenta.', 'Very bright lights hold more charge than the beam can remove in one pass, so they leave solid streaks when they move.'],
    gamma: 0.95, discharge: [0.80, 0.85, 0.74], darkLag: 0.30, beam: 1.15, full: 3.5, boost: 10, burnRate: 0.004, burnKeep: 0.965, burn: [0.80, 0.22, 1], halo: 0.30, haloSize: 3, soft: 1.3, chroma: 6, shift: 3, sat: 1.05, noise: 0.018, black: 0.030, cast: [1.03, 1, 0.95], vignette: 0.25 },
  { id: 'worn', name: 'Worn tube', short: 'Heavy lag, burnt-in ghosts',
    does: ['The same tube after years of use: the beam is weaker, so each pass leaves more behind and everything smears.', 'Bright lights damage the plate for a second or two and leave a purple ghost.', 'More noise, softer picture, duller colour.'],
    gamma: 0.70, discharge: [0.60, 0.70, 0.50], darkLag: 0.50, beam: 0.90, full: 6, boost: 10, burnRate: 0.008, burnKeep: 0.980, burn: [0.85, 0.20, 1], halo: 0.45, haloSize: 4, soft: 1.8, chroma: 8, shift: 4, sat: 0.80, noise: 0.035, black: 0.050, cast: [1, 1.04, 0.95], vignette: 0.40 },
  { id: 'trails', name: 'Long trails', short: 'Exaggerated on purpose',
    does: ['A plate that holds twice the charge with a beam that is too weak to clear it, so lights draw long, saturated streaks.', 'No real camera was set up this way. Colour is pushed too.'],
    gamma: 0.95, discharge: [0.62, 0.68, 0.56], darkLag: 0.30, beam: 0.85, full: 7, boost: 12, burnRate: 0.005, burnKeep: 0.975, burn: [0.90, 0.25, 1], halo: 0.45, haloSize: 3.5, soft: 1.2, chroma: 5, shift: 2.5, sat: 1.60, noise: 0.015, black: 0.025, cast: [1.02, 1, 1], vignette: 0.25 },
];
// Moving film: the photo model run on every frame, at the size of a movie frame.
export const MOVIES = [
  { id: 'm-tungsten', name: 'Movie film, tungsten', look: 'tungsten', format: 'cine8', short: '8 mm, red halos',
    does: ['Each frame goes through the Tungsten 800 model at the size of an 8 mm movie frame. That frame is enlarged about six times more than 35 mm, so grain and halos look about six times bigger.', 'The shutter is open for half of each frame, so motion blurs the way a film camera blurs it. That needs a slow-motion clip; an ordinary clip already has its own blur.'] },
  { id: 'm-daylight', name: 'Movie film, daylight', look: 'daylight', format: 'cine8', short: '8 mm, soft colour',
    does: ['Each frame goes through the Daylight 400 model at the size of an 8 mm movie frame.', 'The grain is drawn fresh for every frame, as it is on real film, which is what makes it shimmer.'] },
  { id: 'm-mono', name: 'Movie film, black and white', look: 'mono', format: 'cine8', short: '8 mm, silver grain',
    does: ['Each frame goes through the Black and white 400 model at the size of an 8 mm movie frame, with new grain every frame.'] },
];
