// Coordinates use the factory artwork's native 1903 × 826 space. The light and
// photograph share a camera so the pin and lens highlights stay aligned on phones.
const shots = {
  inspection: {
    traces: [
      "M1148 505l-23 -2 -11 -24 -39 -3 -10 -23 -15 -2",
      "M1152 519l-29 -2 -10 -20 -32 -3",
      "M1162 544l-14 -1 -8 9 -18 -2",
      "M1174 556l7 17 -14 13 8 20",
      "M1188 557l10 23 26 3 9 18",
      "M1207 536l14 2 12 24 28 4",
      "M1203 520l16 2 9 -11 12 1",
      "M1180 490l-9 -22 12 -12 -6 -17",
      "M1168 489l-4 -10 -22 -3 -7 -18 -17 -2",
    ],
    flares: [[1049,440,25],[1215,456,22],[1176,524,93]],
    reflection: "M1206 292Q1324 260 1408 222T1560 172",
  },
  placement: {
    traces: [
      "M1345 545l-86 -2 -92 -25 -137 -17",
      "M1355 554l-70 -1 -110 -29 -53 -6",
      "M1360 558l-61 6 -84 -23 -67 -6 -134 -35",
      "M1374 557l82 26 -1 31",
      "M1388 555l84 25 2 39",
      "M1403 554l87 23 6 37",
      "M1428 551l95 16 39 2 120 31 221 36",
      "M1449 549l70 13 43 2 134 31 207 32",
      "M1471 545l49 10 42 2 111 25",
      "M1492 535l63 5 37 -9 95 12",
    ],
    flares: [[1118,423,37],[1378,474,95],[1383,520,160]],
    reflection: "M1381 324L1382 476",
  },
  lighting: {
    traces: [],
    flares: [[1124,384,44],[1072,390,53],[1016,396,64],[955,402,72],[885,415,82],
      [814,422,92],[741,431,114],[653,449,134],[508,468,166]],
    reflection: "M1226 219Q1284 200 1349 189L1460 151",
  },
};

export function FactoryLight({ scene }: { scene: keyof typeof shots }) {
  const { traces, flares, reflection } = shots[scene];
  const destination = scene === "inspection" ? [1167, 557] : scene === "placement" ? [1350, 556] : [1035, 553];
  // A fan of copper filaments resolves into the contact point of each shot.
  const threads = Array.from({ length: 16 }, (_, i) => {
    const t = i / 15;
    const [x, y] = destination;
    return `M0 ${670 - 110 * t} C320 ${490 + 310 * t} 535 ${807 - 180 * t} 785 ${688 + 48 * t}
      S${x - 145} ${y + 42 - 170 * t} ${x} ${y + t * 9}`;
  });
  return (
    <svg className="factory-light" viewBox="0 0 1903 826" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={scene + "-copper"} x1="0" y1="0" x2="1" y2="0">
          <stop stopColor="#ff7626" stopOpacity="0"/>
          <stop offset=".36" stopColor="#ff5e0a" stopOpacity=".46"/>
          <stop offset=".64" stopColor="#ff8c38" stopOpacity=".86"/>
          <stop offset=".85" stopColor="#ff6020" stopOpacity=".48"/>
          <stop offset="1" stopColor="#ffaf56" stopOpacity=".1"/>
        </linearGradient>
        <radialGradient id={scene + "-bloom"}>
          <stop stopColor="#fffde1" />
          <stop offset=".1" stopColor="#ffca74" stopOpacity=".94" />
          <stop offset=".32" stopColor="#ff760f" stopOpacity=".54" />
          <stop offset="1" stopColor="#ff5800" stopOpacity="0" />
        </radialGradient>
      </defs>
      <g stroke={`url(#${scene}-copper)`} strokeWidth=".85">
        {threads.map(d => <path key={d} d={d} />)}
      </g>
      <g className="conductors" stroke="#ffba62">
        {[2, 9, 14].map(i => <path key={i} className="fibre-spark" pathLength="100" d={threads[i]} />)}
      </g>
      <g fill={`url(#${scene}-bloom)`}>
        {flares.map(([cx, cy, r]) => <circle key={cx} className="bloom" cx={cx} cy={cy} r={r} />)}
      </g>
      <g className="conductors" strokeLinecap="round" strokeLinejoin="round">
        {traces.map(d => <path key={d} d={d} pathLength="100" className="charge" />)}
        <path d={reflection} pathLength="100" className="glint" />
      </g>
    </svg>
  );
}
