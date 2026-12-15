"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BookOpen, ChevronRight, Cpu, FileCheck2, Files, Library, MessageSquare,
  Network, ShieldCheck, type LucideIcon
} from "lucide-react";
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState
} from "react";
import {
  ApiError,
  api,
  setActiveWikiId as persistActiveWikiId,
  type User
} from "./api";
import { ThemeToggle } from "./theme";

export type NavItem = {
  href: string;
  label: string;
  group?: "primary" | "secondary";
};

type AppShellProps = {
  children: ReactNode;
  navItems: NavItem[];
  productName: string;
};

const PUBLIC_AUTH_PATHS = new Set(["/login", "/forgot-password"]);
const NAV_ICONS: Record<string, LucideIcon> = {
  "/wiki": Network,
  "/sources": Files,
  "/conflicts": FileCheck2,
  "/search": MessageSquare,
  "/schema": ShieldCheck,
  "/models": Cpu
};

const SIDEBAR_DEFAULT_WIDTH = 228;
const SIDEBAR_MIN_WIDTH = 72;
const SIDEBAR_MAX_WIDTH = 320;
const SIDEBAR_COLLAPSE_THRESHOLD = 120;
const SIDEBAR_WIDTH_KEY = "wiki-sidebar-width";

export function AppShell({
  children,
  navItems,
  productName
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(SIDEBAR_DEFAULT_WIDTH);
  const [sidebarResizing, setSidebarResizing] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(!PUBLIC_AUTH_PATHS.has(pathname));
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const sidebarCollapsed = sidebarWidth <= SIDEBAR_COLLAPSE_THRESHOLD;
  const primaryNavItems = navItems.filter((item) => item.group !== "secondary");
  const secondaryNavItems = navItems.filter((item) => item.group === "secondary");
  const workspacePage =
    primaryNavItems.some((item) => item.href === pathname) || pathname === "/schema";

  const checkAuth = useCallback(async (showLoading = true) => {
    if (showLoading) setCheckingAuth(true);
    setAuthError(null);
    try {
      const currentUser = await api.me();
      const wiki = await api.initializeWiki();
      persistActiveWikiId(wiki.id);
      setUser(currentUser);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        router.replace(`/login?next=${encodeURIComponent(pathname)}`);
        return;
      }
      setAuthError(cause instanceof Error ? cause.message : "无法进入个人知识库。");
    } finally {
      if (showLoading) setCheckingAuth(false);
    }
  }, [pathname, router]);

  useEffect(() => {
    if (!PUBLIC_AUTH_PATHS.has(pathname) && !user && !authError) {
      void checkAuth();
    }
  }, [authError, checkAuth, pathname, user]);

  useEffect(() => {
    const savedWidth = Number(window.localStorage.getItem(SIDEBAR_WIDTH_KEY));
    if (Number.isFinite(savedWidth) && savedWidth >= SIDEBAR_MIN_WIDTH && savedWidth <= SIDEBAR_MAX_WIDTH) {
      setSidebarWidth(savedWidth);
    } else if (window.localStorage.getItem("wiki-sidebar-collapsed") === "true") {
      setSidebarWidth(SIDEBAR_MIN_WIDTH);
    }
  }, []);

  useEffect(() => {
    setAccountMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    function closeOnOutsideClick(event: MouseEvent) {
      if (
        accountMenuRef.current &&
        !accountMenuRef.current.contains(event.target as Node)
      ) {
        setAccountMenuOpen(false);
      }
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setAccountMenuOpen(false);
    }
    function refreshUser() {
      void checkAuth(false);
    }
    document.addEventListener("mousedown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    window.addEventListener("wiki-user-updated", refreshUser);
    return () => {
      document.removeEventListener("mousedown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("wiki-user-updated", refreshUser);
    };
  }, [checkAuth]);

  async function logout() {
    try {
      await api.logout();
    } finally {
      setUser(null);
      persistActiveWikiId(null);
      setCheckingAuth(false);
      router.replace("/login");
      router.refresh();
    }
  }

  function startSidebarResize(event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault();
    setSidebarResizing(true);
    let latestWidth = sidebarWidth;
    function onMove(moveEvent: PointerEvent) {
      const clamped = Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, moveEvent.clientX));
      latestWidth = clamped <= SIDEBAR_COLLAPSE_THRESHOLD ? SIDEBAR_MIN_WIDTH : Math.round(clamped);
      setSidebarWidth(latestWidth);
    }
    function onUp() {
      setSidebarResizing(false);
      window.localStorage.setItem(SIDEBAR_WIDTH_KEY, String(latestWidth));
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    }
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  function resetSidebarWidth() {
    setSidebarWidth(SIDEBAR_DEFAULT_WIDTH);
    window.localStorage.setItem(SIDEBAR_WIDTH_KEY, String(SIDEBAR_DEFAULT_WIDTH));
  }

  if (PUBLIC_AUTH_PATHS.has(pathname)) {
    return <><div className="auth-theme-control"><ThemeToggle /></div>{children}</>;
  }

  if (checkingAuth) {
    return <div className="auth-screen" role="status"><span className="loading-dot" />正在准备个人知识库…</div>;
  }

  if (authError || !user) {
    return (
      <div className="auth-screen request-error" role="alert">
        <p>{authError ?? "当前尚未登录。"}</p>
        <button className="button" onClick={() => void checkAuth()} type="button">
          重新检查
        </button>
        <button className="button button-secondary" onClick={() => void logout()} type="button">
          退出登录
        </button>
      </div>
    );
  }

  const accountName = user.username?.trim() || user.display_name;

  return (
    <div
      className="app-shell"
      data-sidebar-collapsed={sidebarCollapsed}
      data-sidebar-resizing={sidebarResizing}
      style={{ "--sidebar-width": `${sidebarWidth}px` } as CSSProperties}
    >
      <aside className="sidebar">
        <div className="brand">
          <span aria-hidden="true" className="brand-mark product-symbol"><BookOpen size={18} strokeWidth={2.2} /></span>
          <div className="brand-full">
            <strong>{productName}</strong>
            <span>AI 知识工作台</span>
          </div>
        </div>
        <span className="nav-section-label">工作空间</span>
        <nav className="side-nav" aria-label="主导航">
          {primaryNavItems.map((item) => {
            const active =
              item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
            const Icon = NAV_ICONS[item.href] ?? BookOpen;
            return (
              <Link
                aria-current={active ? "page" : undefined}
                aria-label={item.label}
                className={active ? "nav-link nav-link-active" : "nav-link"}
                href={item.href}
                key={item.href}
                title={item.label}
              >
                <span className="nav-glyph" aria-hidden="true">
                  <Icon size={17} strokeWidth={1.9} />
                </span>
                <span className="nav-label">{item.label}</span>
              </Link>
            );
          })}
        </nav>
        {secondaryNavItems.length > 0 ? (
          <div className="sidebar-secondary">
            <span className="nav-section-label">系统与配置</span>
            <nav className="side-nav" aria-label="系统配置导航">
              {secondaryNavItems.map((item) => {
                const active =
                  item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
                const Icon = NAV_ICONS[item.href] ?? BookOpen;
                return (
                  <Link
                    aria-current={active ? "page" : undefined}
                    aria-label={item.label}
                    className={active ? "nav-link nav-link-active" : "nav-link"}
                    href={item.href}
                    key={item.href}
                    title={item.label}
                  >
                    <span className="nav-glyph" aria-hidden="true">
                      <Icon size={17} strokeWidth={1.8} />
                    </span>
                    <span className="nav-label">{item.label}</span>
                  </Link>
                );
              })}
            </nav>
          </div>
        ) : (
          <div className="sidebar-workspace" title="个人知识库">
            <Library aria-hidden="true" size={18} />
            <div><strong>个人知识库</strong><span>让知识持续生长</span></div>
          </div>
        )}
        <div
          aria-label="拖动调整左侧边栏宽度，双击恢复默认"
          aria-orientation="vertical"
          className="sidebar-resizer"
          onDoubleClick={resetSidebarWidth}
          onPointerDown={startSidebarResize}
          role="separator"
          title="拖动调整宽度，双击恢复默认"
        />
      </aside>
      <div className={workspacePage ? "shell-content shell-workspace" : "shell-content"}>
        <header className="topbar">
          <div className="topbar-context">
            <Library aria-hidden="true" size={16} />
            <span>个人知识空间</span>
            <ChevronRight aria-hidden="true" size={14} />
            <strong>{navItems.find((item) => pathname.startsWith(item.href))?.label
              ?? (pathname === "/models" ? "模型配置" : pathname === "/profile" ? "个人信息" : "个人知识库")}</strong>
          </div>
          <div className="topbar-actions">
            <ThemeToggle />
            <span className="api-state">{accountName}</span>
            <div className="account-menu" ref={accountMenuRef}>
              <button
                aria-expanded={accountMenuOpen}
                aria-haspopup="menu"
                aria-label="打开账号菜单"
                className="avatar"
                onClick={() => setAccountMenuOpen((open) => !open)}
                title="账号菜单"
                type="button"
              >
                {user.avatar_url ? (
                  <img alt="" src={api.avatarUrl(user.updated_at)} />
                ) : (
                  initials(accountName)
                )}
              </button>
              {accountMenuOpen ? (
                <div aria-label="账号菜单" className="account-dropdown" role="menu">
                  <div className="account-dropdown-user">
                    <strong>{accountName}</strong>
                    <span>{user.email ?? "未绑定邮箱"}</span>
                  </div>
                  <Link
                    className="account-dropdown-item"
                    href="/profile"
                    onClick={() => setAccountMenuOpen(false)}
                    role="menuitem"
                  >
                    个人信息
                  </Link>
                  <Link
                    className="account-dropdown-item"
                    href="/models"
                    onClick={() => setAccountMenuOpen(false)}
                    role="menuitem"
                  >
                    模型配置
                  </Link>
                  <button
                    className="account-dropdown-item account-dropdown-logout"
                    onClick={() => void logout()}
                    role="menuitem"
                    type="button"
                  >
                    退出登录
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </header>
        <main
          className={workspacePage ? "main-content workspace-content" : "main-content"}
          data-page={pathname}
        >
          {children}
        </main>
      </div>
    </div>
  );
}

function initials(name: string): string {
  const first = Array.from(name.trim())[0];
  return first ? first.toUpperCase() : "?";
}
