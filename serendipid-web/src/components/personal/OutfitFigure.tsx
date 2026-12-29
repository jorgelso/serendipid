import type { OutfitPiece } from "@/types/personal";

// An outfit drawn from its data: a plain mannequin with each piece laid on it
// in its own colour, so proportions (where the waist sits, how wide the leg
// is, how long the jacket) and the colours' places can be seen at a glance.
// A sketch, not a photograph. Nothing here is fetched or generated.

const BODY = "#cfc6b9";
const WAIST = 192;
const CENTRE = 110;

type Side = 1 | -1;
const x = (side: Side, value: number) => (side === 1 ? value : 2 * CENTRE - value);

function channels(hex: string): [number, number, number] {
  const value = /^#[0-9a-f]{6}$/i.test(hex) ? hex.slice(1) : "999999";
  return [0, 2, 4].map((at) => Number.parseInt(value.slice(at, at + 2), 16)) as [number, number, number];
}
function mix(hex: string, towards: number, amount: number): string {
  return `#${channels(hex)
    .map((channel) => Math.round(channel + (towards - channel) * amount).toString(16).padStart(2, "0"))
    .join("")}`;
}
const brightness = (hex: string) => {
  const [r, g, b] = channels(hex);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
};
/** A line that shows on the cloth: lighter on dark cloth, darker on light. */
const detail = (hex: string) => (brightness(hex) < 0.32 ? mix(hex, 255, 0.32) : mix(hex, 0, 0.34));
const edge = (hex: string) => (brightness(hex) < 0.2 ? mix(hex, 255, 0.18) : mix(hex, 0, 0.42));

const between = (from: number, to: number, at: number) => from + (to - from) * Math.min(1, Math.max(0, at));

const SLEEVE_END: Record<string, number> = { long: 252, rolled: 190, short: 144 };
function sleevePath(side: Side, end: number, shoulder = 150, extra = 0): string {
  const outer = between(164, 170, (end - 98) / 154) + extra;
  const inner = between(143, 156, (end - 114) / 138);
  return `M${x(side, shoulder)},80 Q${x(side, 163 + extra)},84 ${x(side, 164 + extra)},98 L${x(side, outer)},${end} L${x(side, inner)},${end + 2} L${x(side, 143)},114 Z`;
}

const NECK: Record<string, string> = { crew: "Q110,87 124,73", v: "L110,104 L124,73", scoop: "Q110,108 122,74", high: "L124,73" };
function torsoPath(hem: number, neck: string, shoulder = 150): string {
  const hemX = hem <= 210 ? 137 : between(137, 143, (hem - WAIST) / 44);
  return `M96,73 ${NECK[neck]} L${shoulder},80 L143,114 L137,${WAIST} L${hemX},${hem} L${220 - hemX},${hem} L83,${WAIST} L77,114 L${220 - shoulder},80 Z`;
}

const BOTTOM_END: Record<string, number> = { full: 457, ankle: 436, midi: 392, knee: 346, above_knee: 318, mini: 296 };
const LEG_OUTER: Record<string, number> = { wide: 153, straight: 143, slim: 136 };
function legsPath(end: number, width: string): string {
  const outer = between(143, LEG_OUTER[width] ?? 143, (end - 236) / 221);
  const inner = between(110, width === "slim" ? 116 : 114, (end - 268) / 189);
  return `M83,${WAIST} L137,${WAIST} L143,236 L${outer},${end} L${inner},${end} L110,268 L${220 - inner},${end} L${220 - outer},${end} L77,236 Z`;
}
function skirtPath(top: number, end: number, width: string): string {
  const flare = width === "wide" ? between(8, 30, (end - 236) / 160) : width === "straight" ? 3 : -2;
  return `M83,${top} L137,${top} Q146,236 ${143 + flare},${end} L${77 - flare},${end} Q74,236 83,${top} Z`;
}

const OUTER_END: Record<string, number> = { waist: 210, hip: 252, knee: 346, calf: 404 };
const OUTER_HEM: Record<string, number> = { waist: 141, hip: 147, knee: 151, calf: 153 };

function Pattern({ id, piece }: { id: string; piece: OutfitPiece }) {
  const ink = detail(piece.hex);
  return (
    <pattern id={id} width="7" height="7" patternUnits="userSpaceOnUse">
      <rect width="7" height="7" fill={piece.hex} />
      {piece.pattern === "stripe" && <path d="M3.5,0 V7" stroke={ink} strokeWidth="1.1" />}
      {piece.pattern === "check" && <path d="M3.5,0 V7 M0,3.5 H7" stroke={ink} strokeWidth="0.9" />}
      {piece.pattern === "print" && (
        <>
          <circle cx="1.8" cy="1.8" r="0.9" fill={ink} />
          <circle cx="5.3" cy="5.3" r="0.9" fill={ink} />
        </>
      )}
    </pattern>
  );
}

function Shoe({ side, piece, socks }: { side: Side; piece: OutfitPiece; socks?: OutfitPiece }) {
  const line = edge(piece.hex);
  const shape = piece.shape ?? "loafers";
  const top = shape === "sandals" || shape === "heels" || shape === "flats" ? 458 : 452;
  const sole = `M${x(side, 113)},${top + 4} Q${x(side, 112)},471 ${x(side, 118)},472 L${x(side, 141)},472 Q${x(side, 147)},471 ${x(side, 145)},463 Q${x(side, 139)},${top} ${x(side, 127)},${top} L${x(side, 114)},${top} Z`;
  return (
    <g>
      {socks && <path d={`M${x(side, 114)},418 L${x(side, 132)},418 L${x(side, 131)},456 L${x(side, 114)},456 Z`} fill={socks.hex} stroke={edge(socks.hex)} strokeWidth="0.8" />}
      {shape === "boots" && <path d={`M${x(side, 113)},424 L${x(side, 133)},424 L${x(side, 132)},456 L${x(side, 113)},456 Z`} fill={piece.hex} stroke={line} strokeWidth="1" />}
      {shape === "heels" && <path d={`M${x(side, 114)},462 L${x(side, 117)},472 L${x(side, 113)},472 Z`} fill={piece.hex} stroke={line} strokeWidth="1" />}
      {shape === "sandals" ? (
        <>
          <path d={`M${x(side, 113)},469 L${x(side, 146)},469 L${x(side, 146)},472 L${x(side, 113)},472 Z`} fill={piece.hex} stroke={line} strokeWidth="0.8" />
          <path d={`M${x(side, 116)},458 L${x(side, 121)},469 M${x(side, 128)},456 L${x(side, 137)},469 M${x(side, 122)},457 L${x(side, 129)},469`} stroke={piece.hex} strokeWidth="2.6" strokeLinecap="round" />
        </>
      ) : (
        <path d={sole} fill={piece.hex} stroke={line} strokeWidth="1" strokeLinejoin="round" />
      )}
      {shape === "trainers" && <path d={`M${x(side, 113)},468 L${x(side, 146)},468 L${x(side, 145)},472 L${x(side, 114)},472 Z`} fill="#f3f1ea" stroke={line} strokeWidth="0.6" />}
      {shape === "loafers" && <path d={`M${x(side, 121)},456 Q${x(side, 128)},461 ${x(side, 136)},458`} fill="none" stroke={detail(piece.hex)} strokeWidth="1" />}
      {(shape === "lace_ups" || shape === "trainers" || shape === "boots") && (
        <path d={`M${x(side, 122)},455 L${x(side, 127)},459 M${x(side, 125)},453.5 L${x(side, 130)},457.5`} stroke={detail(piece.hex)} strokeWidth="0.9" strokeLinecap="round" />
      )}
    </g>
  );
}

export default function OutfitFigure({ id, pieces, label }: { id: string; pieces: OutfitPiece[]; label: string }) {
  const by = (slot: string) => pieces.find((piece) => piece.slot === slot);
  const [top, mid, outer, bottom, dress, shoes, socks, belt, scarf, headwear, bag, eyewear, watch] = [
    "top", "mid", "outer", "bottom", "dress", "shoes", "socks", "belt", "scarf", "headwear", "bag", "eyewear", "watch",
  ].map(by);
  // Only a piece worn at the neck is drawn; a ring or a cuff stays in the list beside the figure.
  const chain = pieces.find((piece) => piece.slot === "jewellery" && /chain|necklace|pendant/i.test(piece.item));
  const patterned = pieces.filter((piece) => piece.pattern && piece.pattern !== "plain" && ["top", "mid", "outer", "bottom", "dress", "scarf"].includes(piece.slot));
  const fill = (piece: OutfitPiece) => (patterned.includes(piece) ? `url(#${id}-${piece.slot})` : piece.hex);
  const stroke = (piece: OutfitPiece) => ({ stroke: edge(piece.hex), strokeWidth: 1.1, strokeLinejoin: "round" as const });
  const sides: Side[] = [-1, 1];

  const tucked = Boolean(top?.tucked) && Boolean(bottom);
  const tank = top?.shape === "tank";
  const collared = top && ["shirt", "polo", "blouse"].includes(top.shape ?? "");
  const topNeck = top?.shape === "rollneck" ? "high" : tank ? "scoop" : collared ? "v" : "crew";
  const topHem = tucked ? 206 : 248;
  const bottomEnd = bottom ? BOTTOM_END[bottom.length ?? "full"] ?? 457 : 0;
  const shortLeg = !bottom || bottomEnd < 430 || bottom.shape === "skirt";

  const topLayer = top && (
    <g>
      {top.sleeve && SLEEVE_END[top.sleeve] && !tank && sides.map((side) => <path key={side} d={sleevePath(side, SLEEVE_END[top.sleeve!])} fill={fill(top)} {...stroke(top)} />)}
      <path d={torsoPath(topHem, topNeck, tank ? 136 : 150)} fill={fill(top)} {...stroke(top)} />
      {top.shape === "rollneck" && <path d="M99,60 Q110,57 121,60 L123,76 Q110,81 97,76 Z" fill={top.hex} {...stroke(top)} />}
      {(top.shape === "shirt" || top.shape === "blouse") && <path d={`M110,104 V${topHem}`} stroke={detail(top.hex)} strokeWidth="0.9" />}
      {top.shape === "polo" && <path d="M110,104 V122" stroke={detail(top.hex)} strokeWidth="0.9" />}
      {top.shape === "knit" && !tucked && <path d={`M79,${topHem - 6} H141`} stroke={detail(top.hex)} strokeWidth="0.9" />}
    </g>
  );
  const collar = top && collared && (
    <g>
      {sides.map((side) => (
        <path key={side} d={`M${x(side, 122)},70 L${x(side, 128)},88 L${x(side, 111)},103 L${x(side, 110)},92 Z`} fill={top.hex} {...stroke(top)} />
      ))}
    </g>
  );
  const bottomLayer = bottom && (
    <g>
      <path d={bottom.shape === "skirt" ? skirtPath(WAIST, bottomEnd, bottom.width ?? "straight") : legsPath(bottomEnd, bottom.width ?? "straight")} fill={fill(bottom)} {...stroke(bottom)} />
      <path d={`M83.5,${WAIST + 7} H136.5`} stroke={detail(bottom.hex)} strokeWidth="0.9" />
      {bottom.shape !== "skirt" && (
        <path
          d={`M110,${WAIST + 7} V${WAIST + 40} ${bottom.width !== "slim" && bottom.shape === "trousers" ? `M97,${WAIST + 8} L95,${WAIST + 44} M123,${WAIST + 8} L125,${WAIST + 44}` : ""}`}
          stroke={detail(bottom.hex)}
          strokeWidth="0.9"
          fill="none"
        />
      )}
      {bottom.shape === "jeans" && <path d={`M88,${WAIST + 9} Q90,${WAIST + 22} 80,${WAIST + 26} M132,${WAIST + 9} Q130,${WAIST + 22} 140,${WAIST + 26}`} stroke={detail(bottom.hex)} strokeWidth="0.9" fill="none" />}
      {belt && (
        <>
          <rect x="83.2" y={WAIST - 0.5} width="53.6" height="7" fill={belt.hex} stroke={edge(belt.hex)} strokeWidth="0.8" />
          <rect x="106.5" y={WAIST + 0.5} width="7" height="5" fill="none" stroke={brightness(belt.hex) < 0.4 ? "#c9b27a" : "#6b5a36"} strokeWidth="1" />
        </>
      )}
    </g>
  );
  const dressEnd = dress ? BOTTOM_END[dress.length ?? "midi"] ?? 392 : 0;
  const midHem = 210;
  const outerEnd = outer ? OUTER_END[outer.length ?? "hip"] ?? 252 : 0;
  const outerHem = outer ? OUTER_HEM[outer.length ?? "hip"] ?? 147 : 0;
  const lapelled = outer && (outer.shape === "blazer" || outer.shape === "coat");

  return (
    <svg viewBox="0 0 220 490" role="img" aria-label={label} className="h-full w-full">
      <defs>{patterned.map((piece) => <Pattern key={piece.slot} id={`${id}-${piece.slot}`} piece={piece} />)}</defs>
      <ellipse cx="110" cy="474" rx="62" ry="5" fill="#000" opacity="0.07" />

      {/* The mannequin */}
      <g fill={BODY}>
        <ellipse cx="110" cy="40" rx="17" ry="21" />
        <rect x="103" y="56" width="14" height="20" />
        <path d={torsoPath(240, "crew")} />
        {sides.map((side) => (
          <g key={side}>
            <path d={sleevePath(side, 252)} />
            <ellipse cx={x(side, 163.5)} cy="262" rx="6.5" ry="9.5" />
            <path d={`M${x(side, 143)},232 L${x(side, 132)},456 L${x(side, 114)},456 L${x(side, 110)},262 Z`} />
          </g>
        ))}
      </g>

      {shoes && sides.map((side) => <Shoe key={side} side={side} piece={shoes} socks={socks && shortLeg ? socks : undefined} />)}

      {dress && (
        <g>
          {dress.sleeve && SLEEVE_END[dress.sleeve] && sides.map((side) => <path key={side} d={sleevePath(side, SLEEVE_END[dress.sleeve!])} fill={fill(dress)} {...stroke(dress)} />)}
          <path d={torsoPath(WAIST + 2, "scoop", dress.sleeve === "none" ? 138 : 150)} fill={fill(dress)} {...stroke(dress)} />
          <path d={skirtPath(WAIST, dressEnd, dress.width ?? "straight")} fill={fill(dress)} {...stroke(dress)} />
        </g>
      )}
      {tucked ? (
        <>
          {topLayer}
          {bottomLayer}
        </>
      ) : (
        <>
          {bottomLayer}
          {topLayer}
        </>
      )}
      {chain && <path d="M100,76 Q110,98 120,76" fill="none" stroke={chain.hex} strokeWidth="1.1" />}

      {mid && (
        <g>
          {mid.sleeve === "long" && sides.map((side) => <path key={side} d={sleevePath(side, 252, 150, 1)} fill={fill(mid)} {...stroke(mid)} />)}
          {mid.shape === "cardigan" && mid.open ? (
            sides.map((side) => (
              <path key={side} d={`M${x(side, 121)},72 L${x(side, 151)},80 L${x(side, 144)},114 L${x(side, 139)},${midHem} L${x(side, 119)},${midHem} L${x(side, 117)},112 Z`} fill={fill(mid)} {...stroke(mid)} />
            ))
          ) : (
            <path d={torsoPath(midHem, "v", mid.sleeve === "none" ? 144 : 151)} fill={fill(mid)} {...stroke(mid)} />
          )}
          <path d={`M84,${midHem - 6} H136`} stroke={detail(mid.hex)} strokeWidth="0.9" />
          {mid.shape === "cardigan" && !mid.open && <path d={`M110,104 V${midHem}`} stroke={detail(mid.hex)} strokeWidth="0.9" />}
        </g>
      )}
      {collar}

      {outer && (
        <g>
          {outer.sleeve !== "none" && sides.map((side) => <path key={side} d={sleevePath(side, 254, 152, 2)} fill={fill(outer)} {...stroke(outer)} />)}
          {outer.open ? (
            sides.map((side) => (
              <path
                key={side}
                d={`M${x(side, 121)},71 L${x(side, 152)},79 L${x(side, 145)},114 L${x(side, outerHem)},${outerEnd} L${x(side, 121)},${outerEnd} L${x(side, 119)},112 Z`}
                fill={fill(outer)}
                {...stroke(outer)}
              />
            ))
          ) : (
            <>
              <path
                d={`M97,72 L110,${lapelled ? 118 : 92} L123,72 L152,79 L145,114 L${outerHem},${outerEnd} L${220 - outerHem},${outerEnd} L75,114 L68,79 Z`}
                fill={fill(outer)}
                {...stroke(outer)}
              />
              <path d={`M110,${lapelled ? 118 : 92} V${outerEnd}`} stroke={detail(outer.hex)} strokeWidth="1" />
            </>
          )}
          {sides.map((side) =>
            lapelled ? (
              <path key={side} d={`M${x(side, 121)},71 L${x(side, 134)},102 L${x(side, 121)},128 L${x(side, outer.open ? 119 : 110)},${outer.open ? 112 : 118} Z`} fill={mix(outer.hex, brightness(outer.hex) < 0.3 ? 255 : 0, 0.1)} {...stroke(outer)} />
            ) : outer.shape === "cardigan" || outer.shape === "gilet" ? null : (
              <path key={side} d={`M${x(side, 121)},71 L${x(side, 135)},88 L${x(side, 120)},97 Z`} fill={mix(outer.hex, brightness(outer.hex) < 0.3 ? 255 : 0, 0.1)} {...stroke(outer)} />
            ),
          )}
          {outer.shape === "blouson" && <path d={`M${220 - outerHem + 1},${outerEnd - 7} H${outer.open ? 99 : outerHem - 1} ${outer.open ? `M121,${outerEnd - 7} H${outerHem - 1}` : ""}`} stroke={detail(outer.hex)} strokeWidth="1" fill="none" />}
        </g>
      )}

      {scarf && (
        <g>
          <path d="M96,66 Q110,84 124,66 L126,78 Q110,96 94,78 Z" fill={fill(scarf)} {...stroke(scarf)} />
          <path d="M116,84 L127,84 L129,136 L118,136 Z" fill={fill(scarf)} {...stroke(scarf)} />
        </g>
      )}
      {eyewear && (
        <g fill={eyewear.shape === "sunglasses" ? eyewear.hex : "none"} stroke={eyewear.hex} strokeWidth="1.3">
          <rect x="98" y="35" width="9.5" height="6.5" rx="2.6" />
          <rect x="112.5" y="35" width="9.5" height="6.5" rx="2.6" />
          <path d="M107.5,37.5 H112.5" fill="none" />
        </g>
      )}
      {headwear &&
        (headwear.shape === "brim" ? (
          <g fill={headwear.hex} {...stroke(headwear)}>
            <ellipse cx="110" cy="27" rx="33" ry="6" />
            <path d="M93,27 Q93,7 110,7 Q127,7 127,27 Z" />
          </g>
        ) : headwear.shape === "beret" ? (
          <path d="M90,26 Q92,8 114,9 Q134,11 131,24 Q112,31 90,26 Z" fill={headwear.hex} {...stroke(headwear)} />
        ) : (
          <g fill={headwear.hex} {...stroke(headwear)}>
            <path d="M92,30 Q92,11 110,11 Q128,11 128,30 Z" />
            <path d="M92,29 Q76,29 74,34 L94,33 Z" />
          </g>
        ))}
      {bag && (
        <g>
          <path d={bag.shape === "tote" ? "M70,84 L50,240 M72,90 L66,240" : "M72,84 L52,218"} stroke={edge(bag.hex)} strokeWidth="2" fill="none" />
          {bag.shape === "tote" ? (
            <path d="M40,238 H76 L73,292 H43 Z" fill={bag.hex} {...stroke(bag)} />
          ) : (
            <path d="M40,216 H68 Q70,216 70,220 V242 Q70,246 66,246 H42 Q38,246 38,242 V220 Q38,216 40,216 Z" fill={bag.hex} {...stroke(bag)} />
          )}
        </g>
      )}
      {watch && <rect x="155.5" y="243" width="13" height="5" rx="1.5" fill={watch.hex} stroke={edge(watch.hex)} strokeWidth="0.7" />}
    </svg>
  );
}
