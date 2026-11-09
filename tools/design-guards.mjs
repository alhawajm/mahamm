const paletteNames =
  "slate gray zinc neutral stone red orange amber yellow lime green emerald teal cyan sky blue indigo violet purple fuchsia pink rose black white";
const namedColors = new Set(
  `aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen`.split(
    /\s+/,
  ),
);
const colorUtility =
  "(?:bg|text|border(?:-[xysetblr])?|divide|ring(?:-offset)?|outline|shadow|accent|caret|fill|stroke|decoration|placeholder|from|via|to)";
const paletteUtility = new RegExp(
  `(?<![\\w-])${colorUtility}-(?:${paletteNames.split(" ").join("|")})(?:-\\d{2,3})?(?=$|[^\\w-])`,
  "g",
);
const arbitraryColorUtility = new RegExp(
  `(?<![\\w-])${colorUtility}-\\[(?:color:)?([a-z]+)\\]`,
  "gi",
);
const rawHex =
  /(?<![\w-])#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{4}|[\da-f]{3})(?![\da-f\w-])/gi;
const rawColorFunction =
  /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\((?!\s*var\()[^)]*\)/gi;
const colorProperty =
  /^(?:--[\w-]+|color|background(?:-color)?|backgroundColor|border(?:-[\w-]+)?|borderColor|outline(?:-color)?|outlineColor|box-shadow|boxShadow|text-shadow|textShadow|fill|stroke|stop-color|stopColor|flood-color|floodColor|lighting-color|lightingColor|accent-color|accentColor|caret-color|caretColor|text-decoration-color|textDecorationColor)$/i;

/** @typedef {{index: number, value: string, message: string}} GuardViolation */

/** @param {string} source @param {string} extension @returns {GuardViolation[]} */
export function findDesignViolations(source, extension = ".tsx") {
  /** @type {GuardViolation[]} */
  const violations = [];
  const add = (index, value, message) => {
    if (!violations.some((v) => v.index === index))
      violations.push({ index, value, message });
  };
  for (const match of source.matchAll(paletteUtility))
    add(
      match.index,
      match[0],
      "Use a semantic token utility instead of the Tailwind palette.",
    );
  for (const match of source.matchAll(arbitraryColorUtility)) {
    if (namedColors.has(match[1].toLowerCase()))
      add(
        match.index,
        match[0],
        "Use a semantic color token instead of an arbitrary named color.",
      );
  }
  for (const pattern of [rawHex, rawColorFunction])
    for (const match of source.matchAll(pattern))
      add(
        match.index,
        match[0],
        "Use a semantic color variable instead of a raw color.",
      );

  // Named-color checks target declarations and JSX paint attributes, not prose.
  const declarations =
    extension === ".css"
      ? /(?:^|[;{])\s*([\w-]+)\s*:\s*([^;}]+)/gm
      : /["'`]?\b([\w-]+)["'`]?\s*:\s*["'`]([^"'`]+)["'`]/g;
  for (const match of source.matchAll(declarations)) {
    if (!colorProperty.test(match[1])) continue;
    const withoutVariables = match[2].replace(/var\(\s*--[\w-]+/g, "");
    for (const word of withoutVariables.matchAll(/\b[a-z]+\b/gi))
      if (namedColors.has(word[0].toLowerCase()))
        add(
          match.index,
          word[0],
          "Use a semantic color variable instead of a named color.",
        );
  }
  if (extension !== ".css") {
    const attributes = /\b([\w-]+)\s*=\s*(?:["'`]([^"'`]+)["'`]|\{([^{}]+)\})/g;
    for (const match of source.matchAll(attributes)) {
      if (!colorProperty.test(match[1])) continue;
      const values =
        match[2] !== undefined
          ? [match[2]]
          : [...match[3].matchAll(/["'`]([^"'`]+)["'`]/g)].map(
              (part) => part[1],
            );
      for (const value of values) {
        const withoutVariables = value.replace(/var\(\s*--[\w-]+/g, "");
        if (
          [...withoutVariables.matchAll(/\b[a-z]+\b/gi)].some((word) =>
            namedColors.has(word[0].toLowerCase()),
          )
        )
          add(
            match.index,
            value,
            "Use a semantic color variable instead of a named JSX color.",
          );
      }
    }
  }
  return violations.sort((a, b) => a.index - b.index);
}

const physicalClasses = [
  /(?<![\w-])-?m[lr]-[\w[\].\/-]+/g,
  /(?<![\w-])p[lr]-[\w[\].\/-]+/g,
  /(?<![\w-])-?(left|right)-[\w[\].\/-]+/g,
  /(?<![\w-])text-(left|right)(?![\w-])/g,
  /(?<![\w-])rounded-(?:[lr]|tl|tr|bl|br)(?:-[\w[\]]+)?(?![\w-])/g,
  /(?<![\w-])border-[lr](?:-[\w[\]]+)?(?![\w-])/g,
  /(?<![\w-])(?:float-(?:left|right)|space-x-reverse|flex-row-reverse)(?![\w-])/g,
];
const physicalCss = [
  /\b(?:margin|padding|border)-(?:left|right)\b/g,
  /(?<![\w-])(?:left|right)\s*:/g,
  /\btext-align\s*:\s*(?:left|right)/g,
  /\bfloat\s*:\s*(?:left|right)/g,
];

/** @param {string} source @param {string} extension @returns {GuardViolation[]} */
export function findRtlViolations(source, extension = ".tsx") {
  /** @type {GuardViolation[]} */
  const violations = [];
  let offset = 0;
  for (const line of source.split("\n")) {
    if (!/rtl-ok:\s*\S+/.test(line)) {
      const patterns =
        extension === ".css"
          ? [...physicalClasses, ...physicalCss]
          : physicalClasses;
      for (const pattern of patterns)
        for (const match of line.matchAll(pattern))
          violations.push({
            index: offset + match.index,
            value: match[0],
            message:
              "Use logical start/end layout instead of physical left/right layout.",
          });
    }
    offset += line.length + 1;
  }
  return violations;
}
