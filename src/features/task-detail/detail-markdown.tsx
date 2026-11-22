import Markdown, { type Components } from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import styles from "./detail-content.module.css";

const elements = ["a", "br", "em", "li", "ol", "p", "strong", "ul"];
const components: Components = {
  a: ({ href, children }) => (
    <a dir="auto" href={href} rel="noreferrer">
      {children}
    </a>
  ),
  p: ({ children }) => <p dir="auto">{children}</p>,
  li: ({ children }) => <li dir="auto">{children}</li>,
};

export function DetailMarkdown({ text }: { text: string }) {
  return (
    <div className={styles.markdown}>
      <Markdown
        skipHtml
        allowedElements={elements}
        unwrapDisallowed
        rehypePlugins={[rehypeSanitize]}
        components={components}
      >
        {text}
      </Markdown>
    </div>
  );
}
