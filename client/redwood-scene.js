const TAU = Math.PI * 2;
const clip = (value, min, max) => Math.min(max, Math.max(min, value));
const interpolate = (a, b, amount) => a + (b - a) * amount;

function seededRandom(seed) {
  return () => {
    seed |= 0;
    seed = seed + 0x6d2b79f5 | 0;
    let mix = Math.imul(seed ^ seed >>> 15, 1 | seed);
    mix = mix + Math.imul(mix ^ mix >>> 7, 61 | mix) ^ mix;
    return ((mix ^ mix >>> 14) >>> 0) / 4294967296;
  };
}

function groundHeight(x, z) {
  return z * .041 + .12 * Math.sin(x * .62 + z * .22) +
    .10 * Math.cos(x * .44 - z * .36) + .21 * Math.sin(z * .44 - .4);
}

function trailOffset(x, z) {
  const centre = .2 + 1.5 * Math.sin((z + 1.7) * .145) - .027 * z;
  const halfWidth = 1.42 - .74 * clip(z / 37, 0, 1);
  return Math.abs(x - centre) / halfWidth;
}

// Ones near the camera show the fluted bases; smaller trees establish the rhythm
// of a stand farther up the path. Positions, base radii and heights use world units.
const largeTrees = [
  [-10.2, 5.2, 1.67, 29], [-6.9, 8.2, 1.25, 28],
  [-3.35, 6.25, 1.34, 30], [4.1, 7.75, 1.54, 32], [10.1, 6.1, 1.34, 29],
  [-5.7, 12.1, .95, 25], [-2.9, 12.2, .88, 27], [-1.6, 15.8, .66, 22],
  [2.85, 13.9, .88, 25], [6.8, 13.1, .93, 26], [13.7, 12.7, 1.32, 29],
  [-10.7, 15.5, 1.02, 25], [-7.8, 19.8, .92, 24], [-3.8, 20.1, .94, 29],
  [1.95, 20.9, .76, 26], [5.1, 20.1, 1.03, 30], [9.4, 17.5, 1.00, 25],
  [15.2, 21.3, .92, 27], [-13.9, 23.8, 1.02, 28],
  [-2.55, 24.7, .60, 25], [3.3, 26.8, .77, 29], [-.15, 33.2, .44, 21]
];

export function createRedwood(quality = 1) {
  const random = seededRandom(275431);
  const scatter = seededRandom(671481);
  const points = [];
  const keep = clip(quality, .18, 1) * .43;
  const between = (min, max) => interpolate(min, max, random());
  const phase = () => random() * TAU;

  // Separate thinning from scene generation so density never changes the composition.
  function point(x, y, z, tone, size) {
    const variation = phase();
    if (keep < 1 && scatter() > keep) return;
    points.push(x, y, z, clip(tone, .035, 1), size, variation);
  }

  function cylinder(a, b, radius, count, brightness, tipScale = .2) {
    const [dx, dy, dz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const horizontal = Math.hypot(dx, dz) || 1;
    const length = Math.hypot(dx, dy, dz) || 1;
    const tangent = [dz / horizontal, 0, -dx / horizontal];
    const normal = [-tangent[2] * dy / length, horizontal / length, tangent[0] * dy / length];
    for (let i = 0; i < count; i++) {
      const along = random();
      const around = phase();
      const ridge = radius * interpolate(1, tipScale, along) *
        (1 + .18 * Math.sin(around * 6 + along * 12));
      const cos = Math.cos(around) * ridge;
      const sin = Math.sin(around) * ridge;
      point(a[0] + dx * along + tangent[0] * cos + normal[0] * sin,
        a[1] + dy * along + normal[1] * sin,
        a[2] + dz * along + tangent[2] * cos + normal[2] * sin,
        brightness * between(.56, 1.25), between(.6, 1.35));
    }
  }

  function needles(x, y, z, xRadius, yRadius, zRadius, count, brightness) {
    for (let index = 0; index < count; index++) {
      const ray = phase();
      const surfaceY = between(-1, 1);
      const ring = Math.sqrt(1 - surfaceY * surfaceY) * between(.35, 1);
      const bulge = 1 + .19 * Math.sin(ray * 3 + surfaceY * 4);
      const rim = (1 + Math.cos(ray + .8)) * .06;
      point(x + xRadius * ring * Math.cos(ray) * bulge, y + yRadius * surfaceY,
        z + zRadius * ring * Math.sin(ray) * bulge,
        brightness * between(.51, 1.38) + surfaceY * .035 + rim, between(.55, 1.42));
    }
  }

  function redwood([x, z, girth, height]) {
    const foot = groundHeight(x, z);
    const hero = z < 9 && Math.abs(x) < 5;
    const nearStand = z < 18 && Math.abs(x) < 6;
    const facing = Math.atan2(-3 - z, -x);
    const nearbyLight = Math.exp(-(((x + .7) / 5.2) ** 2 + ((z - 9) / 15) ** 2));
    const bend = between(-.69, .69);
    const sway = between(-.55, .55);
    const grainSeed = phase();
    const branchSeed = phase();
    const keyLight = between(.83, 1.13) * (1 + nearbyLight * .47);
    const knotAt = between(2.4, 8.8);
    const knotTheta = 4.65 + between(-.95, .95);
    const surfaceCount = Math.round(1000 + girth * (hero ? 5700 : nearStand ? 2550 : 1880));
    for (let i = 0; i < surfaceCount; i++) {
      const t = Math.pow(random(), z < 22 ? 1.92 : 1.3);
      const y = t * height;
      const circle = random();
      const theta = (hero && i % 4 !== 0) || (nearStand && i % 4 === 1)
        ? facing + interpolate(-1.53, 1.53, circle) : circle * TAU;
      const grainLean = grainSeed + .10 * Math.sin(y * .67 + grainSeed) + y * .025;
      const coarse = Math.sin(theta * 9 + grainLean) + .55 * Math.cos(theta * 15 - grainLean);
      const fine = .63 * Math.sin(theta * 28 + grainLean * 2) +
        .37 * Math.cos(theta * 42 - .75 * grainLean + y * .14);
      const knotDist = (Math.cos(theta - knotTheta) - 1) * 44 - (y - knotAt) ** 2 * .7;
      const heart = Math.exp(knotDist);
      const roots = Math.max(0, Math.sin(theta * 6 + grainSeed)) ** 4;
      const footFlare = Math.exp(-y * .87) * (.39 + .27 * roots);
      const radius = girth * (.88 - .51 * t + footFlare + .047 * coarse + .032 * fine + .16 * heart);
      const shade = .19 + .20 * Math.max(0, Math.cos(theta + .68 + grainSeed * .12)) +
        .068 * coarse + .078 * fine + .064 * random() - .11 * heart;
      const glint = .14 * Math.max(0, Math.cos(theta + 2.9)) ** 2 + .05 * Math.sin(y * 4 + grainSeed);
      const raking = Math.max(0, Math.cos(theta - facing + .89)) ** 4;
      const frost = (hero ? .24 : .13) * nearbyLight * raking;
      const texturedLight = nearbyLight * raking * .13 * Math.max(0, coarse + .25);
      const bark = .065 + keyLight * (shade + glint) + frost + texturedLight;
      const knotTangle = heart * .24 * Math.sin((y - knotAt) * 4.3);
      point(x + radius * Math.cos(theta) + t * (bend + .40 * Math.sin(t * 5 + grainSeed)) + knotTangle,
        foot + y, z + radius * Math.sin(theta) + sway * t * t, bark,
        between(.69, hero ? 1.75 : 1.60));
    }

    // Large stems have irregular broken lower limbs, with living branches much higher.
    const limbCount = z < 18 ? 3 : 2;
    for (let limb = 0; limb < limbCount; limb++) {
      const along = between(.22, .53);
      const angle = branchSeed + limb * 2.7;
      const strength = between(.36, 1.28) * girth;
      const start = [x + Math.cos(angle) * girth * .61, foot + height * along, z + Math.sin(angle) * girth * .61];
      const end = [start[0] + Math.cos(angle) * strength, start[1] + strength * .76, start[2] + Math.sin(angle) * strength];
      cylinder(start, end, girth * between(.09, .18), Math.round(52 + girth * 60), .42, .08);
    }

    const tierCount = z < 17 ? 7 : 6;
    for (let tier = 0; tier < tierCount; tier++) {
      const along = interpolate(.55, .96, tier / tierCount) + between(-.024, .024);
      const angle = branchSeed + tier * 2.4;
      const reach = (1.21 - along) * between(2.4, 5.4) * Math.sqrt(girth);
      const start = [x + bend * along, foot + height * along, z + sway * along];
      const end = [start[0] + Math.cos(angle) * reach, start[1] + between(.45, 1.8), start[2] + Math.sin(angle) * reach];
      cylinder(start, end, girth * .098, 48, .36);
      for (let tuft = 0; tuft < 3; tuft++) {
        const d = .48 + tuft * .28;
        needles(interpolate(start[0], end[0], d) + between(-.6, .6), end[1] + between(-.66, .5),
          interpolate(start[2], end[2], d) + between(-.6, .6), reach * between(.28, .67), between(.28, .83),
          reach * between(.30, .58), 48, between(.28, .43));
      }
    }
  }

  function fern(x, z, spread, highlight = 0) {
    const base = groundHeight(x, z);
    const twist = phase();
    const fronds = Math.round(between(5, 9));
    const bright = between(.34, .53) + highlight;
    for (let i = 0; i < fronds; i++) {
      const angle = twist + i / fronds * TAU + between(-.2, .2);
      const outward = [Math.cos(angle), Math.sin(angle)];
      const length = spread * between(.49, 1.26);
      const arch = spread * between(.37, .82);
      const stalk = t => [
        x + outward[0] * length * t,
        base + Math.sin(t * 1.95) * arch + .028,
        z + outward[1] * length * t
      ];
      for (let s = 0; s <= 16; s++) {
        const [px, py, pz] = stalk(s / 16);
        point(px, py, pz, bright * .95, .76);
      }
      for (let pinna = 1; pinna <= 10; pinna++) {
        const t = pinna / 11;
        const [px, py, pz] = stalk(t);
        const span = length * (.07 + .24 * Math.sin(Math.PI * t) * (1 - .63 * t));
        for (const sign of [-1, 1]) {
          for (let dot = 0; dot < 7; dot++) {
            const across = random();
            const drift = across * span * .32;
            const side = sign * across * span;
            const y = py - .19 * Math.abs(side) + between(-.02, .02) * (.5 + across);
            point(px - outward[1] * side + outward[0] * drift, y,
              pz + outward[0] * side + outward[1] * drift,
              bright * between(.58, 1.48) * interpolate(1.06, .85, across), between(.54, 1.0 + highlight));
          }
        }
      }
    }
  }

  // The footpath bends around large roots and naturally recedes into the ground cover.
  for (let i = 0; i < 18000; i++) {
    const z = .8 + Math.pow(random(), 1.55) * 44;
    const x = between(-1, 1) * (4.8 + (z + 3) * .76);
    const inTrail = trailOffset(x, z) < between(.83, 1.19);
    const noise = Math.sin(x * 1.17 - z * .72) * Math.sin(z * 1.84 + x * 1.22);
    const moss = inTrail ? between(.006, .038) : between(.015, .18) * (.72 + noise * .28);
    const brightness = inTrail ? between(.105, .29) : (between(.25, .48) + noise * .066);
    point(x, groundHeight(x, z) + moss, z, brightness, between(.57, inTrail ? 1.13 : 1.48));
  }

  for (const tree of largeTrees) redwood(tree);
  for (let i = 0; i < 43; i++) {
    const z = between(21.3, 52);
    const x = between(-26, 26);
    if (trailOffset(x, z) < 1.4 || largeTrees.some(([tx, tz]) => Math.hypot(x - tx, z - tz) < 1.34)) continue;
    redwood([x, z, between(.29, .64), between(15, 29)]);
  }

  // Low ferns and loose understory alternate with open path and black pockets.
  fern(-1.42, 4.65, .93, .26);
  fern(2.92, 6.43, 1.04, .20);
  fern(-1.15, 8.74, .83, .20);
  fern(2.71, 10.74, .64, .18);
  for (let i = 0; i < 62; i++) {
    const z = 2.25 + Math.pow(random(), 1.78) * 34;
    const nearPath = i % 4 === 0;
    const width = nearPath ? 4.3 : 5 + (z + 3) * .39;
    const x = between(-width, width);
    if (trailOffset(x, z) > 1.18) fern(x, z, between(.26, .8));
  }

  for (let i = 0; i < 80; i++) {
    const z = between(5, 40);
    const span = 5 + z * .58;
    const x = between(-span, span);
    if (trailOffset(x, z) < 2.33) continue;
    const scale = between(.24, .81);
    needles(x, groundHeight(x, z) + scale * between(.47, 1.18), z,
      scale * between(.51, 1.25), scale * .53, scale, 57, between(.28, .54));
  }

  // A sparse light column picks out depth in the gap between the larger trunks.
  for (let i = 0; i < 3100; i++) {
    const z = between(10, 47);
    const y = between(.08, 15);
    const spread = .77 + z * .043;
    const x = between(-spread, spread) - y * .24 + (z - 25) * .081;
    const edge = Math.abs(x + y * .24 - (z - 25) * .081) / spread;
    if (random() < edge * edge) continue;
    point(x, y + groundHeight(x, z), z, between(.10, .36) * (1 - edge * .3), between(.38, .77));
  }

  return Float32Array.from(points);
}
