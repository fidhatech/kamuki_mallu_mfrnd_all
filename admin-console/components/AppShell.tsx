"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTheme } from "next-themes";
import { motion } from "motion/react";
import {
  LayoutDashboard,
  Users,
  UserRound,
  Image as ImageIcon,
  Wallet,
  Banknote,
  BellRing,
  KeyRound,
  ScrollText,
  LogOut,
  Coins,
  Gift,
} from "lucide-react";
import { Avatar, AvatarFallback } from "./ui/avatar";
import { AnimatedThemeToggler } from "./ui/animated-theme-toggler";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { Separator } from "./ui/separator";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from "./ui/sidebar";
import type { SessionUser } from "../lib/types";

const SIDEBAR_COOKIE_NAME = "sidebar_state";

const readSidebarCookie = () => {
  const match = document.cookie.match(new RegExp(`(?:^|; )${SIDEBAR_COOKIE_NAME}=([^;]*)`));
  return match ? match[1] === "true" : true;
};

const NAV = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/creators", label: "Creators", icon: Users },
  { href: "/pricing", label: "Pricing", icon: Coins },
  { href: "/bonus", label: "Bonus coins", icon: Gift },
  { href: "/users", label: "Users", icon: UserRound },
  { href: "/content", label: "Content", icon: ImageIcon },
  { href: "/payments", label: "Payments", icon: Wallet },
  { href: "/payouts", label: "Payouts", icon: Banknote },
  { href: "/notifications", label: "Notifications", icon: BellRing },
  { href: "/bypass-numbers", label: "Bypass numbers", icon: KeyRound },
  { href: "/audit-log", label: "Audit log", icon: ScrollText },
];

const isActiveRoute = (href: string, pathname: string) =>
  href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);

export function AppShell({
  user,
  onSignOut,
  children,
}: {
  user: SessionUser;
  onSignOut: () => void;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const current = NAV.find((n) => isActiveRoute(n.href, pathname));
  const { resolvedTheme, setTheme } = useTheme();
  // next-themes can't know the resolved theme until after mount (it reads localStorage /
  // matchMedia client-side) — gate the toggler's controlled `theme` prop on mount the same way
  // the previous ThemeToggle did, so it never guesses "light" and shows the wrong icon for one
  // paint while the real value is still resolving.
  const [themeMounted, setThemeMounted] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setThemeMounted(true);
  }, []);

  // SidebarProvider defaults `open` to true on every mount, which is what made the sidebar's
  // collapsed state reset on every route navigation (each page remounts AppShell fresh). The
  // provider already persists a `sidebar_state` cookie on every toggle — this just reads it
  // back. SSR always renders expanded (no `document` on the server); the mount-effect below
  // then snaps to the stored preference before the user has time to notice, which is a better
  // trade than resetting on every navigation.
  const [sidebarOpen, setSidebarOpen] = useState(true);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSidebarOpen(readSidebarCookie());
  }, []);

  const handleThemeChange = useCallback(
    (next: "light" | "dark") => setTheme(next),
    [setTheme],
  );

  return (
    <SidebarProvider open={sidebarOpen} onOpenChange={setSidebarOpen}>
      <Sidebar>
        <SidebarHeader>
          <Link href="/" aria-label="Mallu Frnd admin — dashboard" className="flex items-center gap-2.5 rounded-lg px-1.5 py-1">
            {/* Two cut-outs of the same emblem: the silhouettes are ink on light and paper on
             * dark, since a black couple disappears into the dark sidebar. */}
            <Image src="/brand/mark-light.png" alt="" width={40} height={40} priority className="size-10 dark:hidden" />
            <Image src="/brand/mark-dark.png" alt="" width={40} height={40} priority className="hidden size-10 dark:block" />
            <span className="flex flex-col leading-none">
              <span className="font-heading text-lg font-semibold tracking-tight">
                Mallu <span className="text-brand">Frnd</span>
              </span>
              <span className="mt-1 text-[0.625rem] font-medium tracking-[0.18em] text-muted-foreground uppercase">
                Admin console
              </span>
            </span>
          </Link>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupLabel>Platform</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu className="gap-1">
                {NAV.map(({ href, label, icon: Icon }) => (
                  <SidebarMenuItem key={href}>
                    <SidebarMenuButton
                      render={<Link href={href} />}
                      isActive={isActiveRoute(href, pathname)}
                      // Hover is a half-strength wash so it never reads as a second
                      // selected item next to the real one.
                      className="rounded-full hover:bg-sidebar-accent/50 hover:text-sidebar-foreground data-active:hover:bg-sidebar-accent data-active:hover:text-sidebar-accent-foreground"
                    >
                      <Icon />
                      <span>{label}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <button className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-sidebar-accent">
                  <Avatar className="size-7">
                    <AvatarFallback>{user.name.slice(0, 1).toUpperCase()}</AvatarFallback>
                  </Avatar>
                  <span className="flex-1 truncate">{user.name}</span>
                </button>
              }
            />
            <DropdownMenuContent side="top" align="start" className="w-56">
              <div className="truncate px-2 py-1.5 text-xs text-muted-foreground">
                {user.email}
              </div>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={onSignOut}>
                <LogOut />
                Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </SidebarFooter>
      </Sidebar>
      <SidebarInset>
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
          <SidebarTrigger />
          <Separator orientation="vertical" className="h-4" />
          <span className="flex-1 text-sm font-medium text-muted-foreground">
            {current?.label ?? ""}
          </span>
          {themeMounted && (
            <AnimatedThemeToggler
              aria-label="Toggle theme"
              theme={resolvedTheme === "dark" ? "dark" : "light"}
              onThemeChange={handleThemeChange}
              className="inline-flex size-7 items-center justify-center rounded-full text-muted-foreground hover:bg-sidebar-accent hover:text-foreground [&_svg]:size-4"
            />
          )}
        </header>
        <div className="flex-1 overflow-auto p-6">
          {/* Keyed on the route so each page comes into focus as you move around the console: a
           * lighter cousin of the sign-in hand-off (less blur, less travel, quicker) so switching
           * pages feels smooth without slowing anyone down. Enter-only: the App Router swaps the
           * old page out immediately, so there is nothing to exit. Transform and filter are
           * cleared at the end because either would re-anchor the page's position:fixed bars. */}
          <motion.div
            key={pathname}
            initial={{ opacity: 0, y: 6, scale: 0.995, filter: "blur(4px)" }}
            animate={{
              opacity: 1,
              y: 0,
              scale: 1,
              filter: "blur(0px)",
              transitionEnd: { transform: "none", filter: "none" },
            }}
            transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
            className="origin-top"
          >
            {children}
          </motion.div>
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}
