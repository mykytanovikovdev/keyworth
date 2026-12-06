import { Info } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { answerClassName } from "./answer-styles.ts";
import { markFigures } from "./figure-marks.ts";
import { fadeWords } from "./word-fade.ts";

/*
 * An answer's text: the model writes markdown, which becomes plain React
 * elements. No HTML in it is ever rendered (`skipHtml`), nothing loads from
 * elsewhere (no images), and a link shows as its words only: the model cannot
 * put an address in front of someone to click (CLAUDE.md, rule 6).
 */

const strong = ({ children }: { children?: ReactNode }) => (
  <p>
    <strong>{children}</strong>
  </p>
);

const COMPONENTS: Components = {
  a: ({ children }) => <span>{children}</span>,
  // Headings read as a bold line: an answer is a short reply, not a document.
  h1: strong,
  h2: strong,
  h3: strong,
  h4: strong,
  h5: strong,
  h6: strong,
  // A wide table scrolls by itself, never the page.
  table: ({ children }) => (
    <div className="my-4 overflow-x-auto">
      <table>{children}</table>
    </div>
  ),
};

interface AnswerProps {
  text: string;
  /** Being written now: its words fade in as they come. */
  streaming?: boolean;
  /** Figures no tool returned and the user did not write, once it ends. */
  unchecked?: readonly string[];
}

export function Answer({
  text,
  streaming = false,
  unchecked = [],
}: AnswerProps) {
  // As it began: an answer that faded in keeps its words as they are when it
  // ends, and one read back, whole, never fades.
  const [fades] = useState(streaming);
  // Marked once the answer has ended; the figures as one string, so a new
  // array holding the same ones does not rebuild the renderer's plugins.
  const key = streaming ? "" : unchecked.join("\n");
  const marks = key === "" ? [] : key.split("\n");
  const plugins = useMemo(
    () => [
      ...(fades ? [fadeWords] : []),
      markFigures(key === "" ? [] : key.split("\n")),
    ],
    [fades, key],
  );
  return (
    <div>
      <div className={answerClassName}>
        <Markdown
          remarkPlugins={[remarkGfm]}
          rehypePlugins={plugins}
          skipHtml
          disallowedElements={["img"]}
          unwrapDisallowed
          components={COMPONENTS}
        >
          {text}
        </Markdown>
      </div>
      {marks.length > 0 && <UncheckedNote figures={marks} />}
    </div>
  );
}

/** Under an answer with figures from nowhere: which, and what to do. */
function UncheckedNote({ figures }: { figures: readonly string[] }) {
  return (
    <p className="mt-3 flex items-start gap-1.5 text-xs text-fg-muted">
      <Info
        aria-hidden="true"
        className="mt-px size-3.5 shrink-0 text-warning"
      />
      <span>
        Not found in your data: {figures.join("; ")}. The AI wrote{" "}
        {figures.length === 1 ? "it" : "them"} itself, so check before you rely
        on {figures.length === 1 ? "it" : "them"}.
      </span>
    </p>
  );
}
