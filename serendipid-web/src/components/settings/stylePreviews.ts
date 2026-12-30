import type { StaticImageData } from "next/image";
import type { WebStyleId } from "@/skins/styles";
import atlasLaptop from "./previews/atlas-laptop.webp";
import atlasPhone from "./previews/atlas-phone.webp";
import catalogueLaptop from "./previews/catalogue-laptop.webp";
import cataloguePhone from "./previews/catalogue-phone.webp";
import periodicalLaptop from "./previews/periodical-laptop.webp";
import periodicalPhone from "./previews/periodical-phone.webp";
import pulseLaptop from "./previews/pulse-laptop.webp";
import pulsePhone from "./previews/pulse-phone.webp";
import screeningLaptop from "./previews/screening-laptop.webp";
import screeningPhone from "./previews/screening-phone.webp";

/** What each web style looks like, with stand-in posts. See previews/README.md. */
export const STYLE_PREVIEWS: Record<WebStyleId, { laptop: StaticImageData; phone: StaticImageData }> = {
  atlas: { laptop: atlasLaptop, phone: atlasPhone },
  catalogue: { laptop: catalogueLaptop, phone: cataloguePhone },
  periodical: { laptop: periodicalLaptop, phone: periodicalPhone },
  pulse: { laptop: pulseLaptop, phone: pulsePhone },
  screening: { laptop: screeningLaptop, phone: screeningPhone },
};
