import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type GlassCardElement = "div" | "section" | "header" | "main";

export type GlassCardProps<T extends GlassCardElement = "div"> = {
  layer: 1 | 2;
  as?: T;
  className?: string;
  children: ReactNode;
} & Omit<ComponentPropsWithoutRef<T>, "as" | "children" | "className">;

export function GlassCard<T extends GlassCardElement = "div">({
  layer,
  as,
  className,
  children,
  ...rest
}: GlassCardProps<T>) {
  const Component = (as ?? "div") as GlassCardElement;

  return (
    <Component
      className={cn(
        layer === 1 ? "glass-layer-1" : "glass-layer-2 rounded-[20px]",
        className
      )}
      {...(rest as ComponentPropsWithoutRef<"div">)}
    >
      {children}
    </Component>
  );
}
