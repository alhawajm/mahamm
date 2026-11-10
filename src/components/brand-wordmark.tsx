import Image from "next/image";

export interface BrandWordmarkProps {
  alt: string;
  className?: string;
  priority?: boolean;
}

/** CSS displays exactly one matching-size variant, including before hydration. */
export function BrandWordmark({
  alt,
  className,
  priority = false,
}: BrandWordmarkProps) {
  return (
    <span className={["brand-wordmark", className].filter(Boolean).join(" ")}>
      <Image
        className="brand-wordmark--light"
        src="/brand/raedat-wordmark.svg"
        alt={alt}
        width={125}
        height={80}
        priority={priority}
        fetchPriority={priority ? "high" : undefined}
        unoptimized
      />
      <Image
        className="brand-wordmark--dark"
        src="/brand/raedat-wordmark-white.svg"
        alt={alt}
        width={125}
        height={80}
        priority={priority}
        fetchPriority={priority ? "high" : undefined}
        unoptimized
      />
    </span>
  );
}
