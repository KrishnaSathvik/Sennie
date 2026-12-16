/** Short to look at, and whole for who listens. */
const SHORT: Record<string, string> = { "beats a minute": "BPM", "words a minute": "words/min", decibels: "dB", milliseconds: "ms" };
export const Units = ({ text }: { text: string }) =>
  text.split(/(beats a minute|words a minute|decibels|milliseconds)/).map((part, index) =>
    SHORT[part] ? (
      <span key={index} style={{ whiteSpace: "nowrap" }}>
        <span aria-hidden="true">{SHORT[part]}</span>
        <span className="sr">{part}</span>
      </span>
    ) : (
      part
    ),
  );
