"use client";

import { SlidersHorizontal } from "lucide-react";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

/**
 * Houses the secondary, occasionally-used filters (free-text narrowing fields today;
 * whatever gets added later) behind one trigger — the toolbar row's width stays fixed no
 * matter how many filter dimensions a page eventually grows, unlike a wall of always-visible
 * inputs. `activeCount` surfaces on the trigger itself so a narrowed list is never silently
 * narrowed — the operator can see at a glance that something in here is set.
 */
export function FilterPopover({
  activeCount,
  children,
}: {
  activeCount: number;
  children: React.ReactNode;
}) {
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button variant="outline" size="sm">
            <SlidersHorizontal />
            Filters
            {activeCount > 0 && (
              <Badge className="h-4 min-w-4 justify-center rounded-full px-1 text-[10px]">
                {activeCount}
              </Badge>
            )}
          </Button>
        }
      />
      <PopoverContent className="w-72 space-y-3" align="end">
        {children}
      </PopoverContent>
    </Popover>
  );
}
