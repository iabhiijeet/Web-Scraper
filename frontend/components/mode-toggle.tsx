"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { AnimatePresence, motion } from "motion/react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

export function ModeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const isDark = resolvedTheme === "dark";

  if (!resolvedTheme) {
    return <Skeleton className="size-9 rounded-md" />;
  }

  return (
    <Button
      variant="outline"
      size="icon"
      aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
      title={isDark ? "Light theme" : "Dark theme"}
      onClick={() => setTheme(isDark ? "light" : "dark")}
      className="relative size-9 overflow-hidden rounded-full bg-background/60 backdrop-blur"
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={isDark ? "moon" : "sun"}
          initial={{ y: 12, opacity: 0, rotate: 90 }}
          animate={{ y: 0, opacity: 1, rotate: 0 }}
          exit={{ y: -12, opacity: 0, rotate: -90 }}
          transition={{ type: "spring", stiffness: 400, damping: 28 }}
          className="grid place-items-center"
        >
          {isDark ? (
            <Moon className="size-[1.1rem] text-primary" />
          ) : (
            <Sun className="size-[1.1rem] text-amber-500" />
          )}
        </motion.span>
      </AnimatePresence>
    </Button>
  );
}
