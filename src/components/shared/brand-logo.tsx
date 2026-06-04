import React from "react";
import { SITE_NAME } from "@/lib/brand";
import { cn } from "@/lib/utils";

const BRAND_LOGO_SRC = "/albos-technologies-logo.png";

interface BrandLogoProps {
  className?: string;
  markOnly?: boolean;
  alt?: string;
}

export function BrandLogo({
  className,
  markOnly = false,
  alt = SITE_NAME,
}: BrandLogoProps) {
  if (markOnly) {
    return (
      <span
        role="img"
        aria-label={alt}
        className={cn(
          "inline-flex aspect-[78/99] shrink-0 overflow-hidden",
          className
        )}
      >
        <img
          src={BRAND_LOGO_SRC}
          alt=""
          aria-hidden="true"
          className="brand-logo h-full w-auto max-w-none object-contain"
          draggable={false}
        />
      </span>
    );
  }

  return (
    <img
      src={BRAND_LOGO_SRC}
      alt={alt}
      width={371}
      height={99}
      className={cn("brand-logo block h-auto w-auto shrink-0 object-contain", className)}
      draggable={false}
    />
  );
}
