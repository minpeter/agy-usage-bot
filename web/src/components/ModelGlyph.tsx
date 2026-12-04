import { cn } from "@/lib/utils";

/**
 * Model identity without a legend lookup.
 *
 * Gemini keeps its four-point sparkle and Claude·GPT its radial asterisk, so the
 * marker on the timeline reads as the product it belongs to instead of an
 * arbitrary circle/diamond pair the reader has to decode.
 */
export function ModelGlyph({
  kind,
  className,
  title,
}: {
  kind: "gemini" | "claude";
  className?: string;
  title?: string;
}) {
  const shared = {
    viewBox: "0 0 16 16",
    className: cn("shrink-0", className),
    "aria-hidden": title ? undefined : true,
    role: title ? "img" : undefined,
  };

  if (kind === "gemini") {
    return (
      <svg {...shared} fill="currentColor">
        {title && <title>{title}</title>}
        <path d="M8 .6c.7 3.9 3.5 6.7 7.4 7.4-3.9.7-6.7 3.5-7.4 7.4-.7-3.9-3.5-6.7-7.4-7.4C4.5 7.3 7.3 4.5 8 .6Z" />
      </svg>
    );
  }

  return (
    <svg
      {...shared}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    >
      {title && <title>{title}</title>}
      <path d="M8 1.4v13.2M1.4 8h13.2M3.6 3.6l8.8 8.8M12.4 3.6l-8.8 8.8" />
    </svg>
  );
}
