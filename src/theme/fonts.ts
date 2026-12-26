import { Bricolage_Grotesque, Figtree, Geist_Mono } from "next/font/google";

/** Text. Any Google font works: change the import and the name below. */
const body = Figtree({ subsets: ["latin"], variable: "--font-body" });

/** Titles and large numbers. */
const display = Bricolage_Grotesque({
  subsets: ["latin"],
  variable: "--font-display",
});

const code = Geist_Mono({ subsets: ["latin"], variable: "--font-code" });

export const fontVariables = `${body.variable} ${display.variable} ${code.variable}`;
