'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LogOut,
  Home,
  Users,
  Settings,
  Search,
  Mail,
  RotateCcw,
  Phone,
  Shield,
  Sparkles,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  Compass,
  X
} from 'lucide-react';
import { cn } from '@/src/lib/utils';
import { useAuthStore } from '@/src/features/auth/store';
import { useSidebarStore } from '@/src/lib/sidebarStore';
import { useQuery } from '@tanstack/react-query';
import api from '@/src/lib/axios';

// Authentic WhatsApp SVG Icon (Bootstrap Icons bi-whatsapp)
function WhatsAppIcon({ className = "w-[21px] h-[21px]" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <path d="M13.601 2.326A7.85 7.85 0 0 0 7.994 0C3.627 0 .068 3.558.064 7.926c0 1.399.366 2.76 1.057 3.965L0 16l4.204-1.102a7.9 7.9 0 0 0 3.79.965h.004c4.368 0 7.926-3.558 7.93-7.93A7.9 7.9 0 0 0 13.6 2.326zM7.994 14.521a6.6 6.6 0 0 1-3.356-.92l-.24-.144-2.494.654.666-2.433-.156-.251a6.56 6.56 0 0 1-1.007-3.505c0-3.626 2.957-6.584 6.591-6.584a6.56 6.56 0 0 1 4.66 1.931 6.56 6.56 0 0 1 1.928 4.66c-.004 3.639-2.961 6.592-6.592 6.592m3.615-4.934c-.197-.099-1.17-.578-1.353-.646-.182-.065-.315-.099-.445.099-.133.197-.513.646-.627.775-.114.133-.232.148-.43.05-.197-.1-.836-.308-1.592-.985-.59-.525-.985-1.175-1.103-1.372-.114-.198-.011-.304.088-.403.087-.088.197-.232.296-.346.1-.114.133-.198.198-.33.065-.134.034-.248-.015-.347-.05-.099-.445-1.076-.612-1.47-.16-.389-.323-.335-.445-.34-.114-.007-.247-.007-.38-.007a.73.73 0 0 0-.529.247c-.182.198-.691.677-.691 1.654s.71 1.916.81 2.049c.098.133 1.394 2.132 3.383 2.992.47.205.84.326 1.129.418.475.152.904.129 1.246.08.38-.058 1.171-.48 1.338-.943.164-.464.164-.86.114-.943-.049-.084-.182-.133-.38-.232" />
    </svg>
  );
}

interface NavItemConfig {
  name: string;
  href: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  status?: string;
}

interface NavGroupConfig {
  title: string;
  items: NavItemConfig[];
}

interface FloatingTooltipState {
  label: string;
  status?: string;
  top: number;
  left: number;
}

export default function Sidebar() {
  const pathname = usePathname();
  const logout = useAuthStore((state) => state.logout);
  const user = useAuthStore((state) => state.user);

  const {
    isCollapsed,
    toggleCollapse,
    isMobileOpen,
    setMobileOpen,
    collapsedSections,
    toggleSection
  } = useSidebarStore();

  const [logoError, setLogoError] = useState(false);
  const [tooltip, setTooltip] = useState<FloatingTooltipState | null>(null);

  // Close mobile drawer on Escape key
  useEffect(() => {
    if (!isMobileOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileOpen(false);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isMobileOpen, setMobileOpen]);

  const handleToggleCollapse = () => {
    setTooltip(null);
    toggleCollapse();
  };

  const { data: userProfile } = useQuery({
    queryKey: ['userProfile'],
    queryFn: async () => {
      try {
        const res = await api.get('/users/me');
        return res.data;
      } catch {
        return null;
      }
    },
    refetchOnWindowFocus: false,
  });

  const isAdmin =
    user?.role?.toLowerCase() === 'admin' ||
    userProfile?.role?.toLowerCase() === 'admin' ||
    userProfile?.is_superuser === true;

  const userEmail = (user?.email || userProfile?.email || '')?.toLowerCase();
  const isKutchTourGuide = userEmail === 'kutchtourguide@gmail.com';
  const userAccess = (userProfile as any)?.auto_leadfinder_access ?? (user as any)?.auto_leadfinder_access;
  const hasAutoLeadFinderAccess =
    isAdmin ||
    userAccess === true ||
    (isKutchTourGuide && userAccess !== false);

  const hasEmailAccess =
    isAdmin ||
    Boolean((userProfile as any)?.email_automation_access ?? (user as any)?.email_automation_access);

  const hasWhatsAppAccess =
    isAdmin ||
    Boolean((userProfile as any)?.whatsapp_automation_access ?? (user as any)?.whatsapp_automation_access);

  const navGroups: NavGroupConfig[] = [
    {
      title: 'OVERVIEW',
      items: [
        {
          name: 'Home',
          href: '/dashboard',
          icon: Home,
        },
      ]
    },
    {
      title: 'LEAD MANAGEMENT',
      items: [
        {
          name: 'Search Leads',
          href: '/dashboard/search',
          icon: Search,
        },
        {
          name: 'Leads',
          href: '/dashboard/leads',
          icon: Users,
        },
        {
          name: 'Search History',
          href: '/dashboard/search/history',
          icon: RotateCcw,
        },
      ]
    },
    {
      title: 'AUTOMATION',
      items: [
        ...(hasAutoLeadFinderAccess ? [{
          name: 'Auto LeadFinder',
          href: '/dashboard/auto-leadfinder',
          icon: Compass,
          status: 'Active',
        }] : []),
        {
          name: 'AI Content Generator',
          href: '/dashboard/ai-content',
          icon: Sparkles,
        },
        ...(hasWhatsAppAccess ? [{
          name: 'WhatsApp Automation',
          href: '/dashboard/whatsapp-ai',
          icon: WhatsAppIcon,
        }] : []),
        {
          name: 'Calling AI Agent',
          status: 'In Progress',
          href: '/dashboard/calling-ai',
          icon: Phone,
        },
        ...(hasEmailAccess ? [{
          name: 'Mail Sender',
          href: '/dashboard/email-ai',
          icon: Mail,
        }] : []),
      ]
    },
    {
      title: 'ACCOUNT',
      items: [
        {
          name: 'Settings',
          href: '/dashboard/settings',
          icon: Settings,
        },
      ]
    }
  ];

  const adminGroup: NavGroupConfig = {
    title: 'ADMIN',
    items: [
      {
        name: 'User Management',
        href: '/dashboard/admin/users',
        icon: Users,
      },
      {
        name: 'User Activity',
        href: '/dashboard/admin/user-activity',
        icon: Shield,
      },
    ]
  };

  const allGroups = isAdmin ? [...navGroups, adminGroup] : navGroups;

  // Compute user display details
  const displayEmail = userProfile?.email || user?.email || 'info@optiinfo.com';
  const displayRole = userProfile?.role || user?.role || 'Administrator';
  const initialLetter = (displayEmail[0] || 'N').toUpperCase();

  const handleLinkClick = () => {
    setTooltip(null);
    if (isMobileOpen) {
      setMobileOpen(false);
    }
  };

  const showCollapsedTooltip = (
    e: React.MouseEvent<HTMLElement> | React.FocusEvent<HTMLElement>,
    label: string,
    status?: string
  ) => {
    if (!isCollapsed) return;
    const rect = e.currentTarget.getBoundingClientRect();
    setTooltip({
      label,
      status,
      top: rect.top + rect.height / 2,
      left: rect.right + 12,
    });
  };

  const hideCollapsedTooltip = () => {
    setTooltip(null);
  };

  const formatSectionLabel = (title: string) =>
    title
      .toLowerCase()
      .replace(/\b\w/g, (char) => char.toUpperCase());

  return (
    <>
      {/* Mobile Backdrop */}
      {isMobileOpen && (
        <div
          onClick={() => setMobileOpen(false)}
          className="fixed inset-0 bg-[#24231F]/25 backdrop-blur-[2px] z-40 lg:hidden transition-opacity duration-200"
          aria-hidden="true"
        />
      )}

      {/* Main Sidebar Aside */}
      <aside
        aria-label="Primary navigation"
        className={cn(
          "bg-[#FDFCF9] text-[#24231F] border-r border-[#EAE8E1] flex flex-col h-screen shrink-0 z-50 select-none shadow-[2px_0_16px_rgba(36,35,31,0.03)] transition-[width,transform] duration-200 ease-out overflow-x-hidden",
          // Expanded: 290px, Collapsed: 80px
          isCollapsed ? "w-[80px]" : "w-[290px]",
          // Mobile off-canvas drawer
          "fixed lg:static inset-y-0 left-0",
          isMobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        )}
      >
        {/* Top Header: Brand Logo + Name + Collapse/Expand Toggle */}
        <div
          className={cn(
            "shrink-0 transition-all duration-200",
            isCollapsed ? "px-3 pt-5 pb-3" : "px-5 pt-5 pb-4"
          )}
        >
          {!isCollapsed ? (
            <div className="flex items-center justify-between gap-2">
              <Link
                href="/dashboard"
                onClick={handleLinkClick}
                className="flex items-center gap-3 min-w-0 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D65BB8]/40 rounded-xl"
              >
                {!logoError ? (
                  <img
                    src="/logo_mark.png?v=2"
                    alt="LeadFinderAgent"
                    className="w-9 h-9 object-contain shrink-0 transition-transform duration-200 group-hover:scale-105"
                    onError={() => setLogoError(true)}
                  />
                ) : (
                  <div className="w-9 h-9 rounded-xl bg-[#F0EDE7] border border-[#EAE8E1] flex items-center justify-center shrink-0">
                    <Sparkles className="w-5 h-5 text-[#D65BB8]" />
                  </div>
                )}
                <div className="flex flex-col min-w-0">
                  <span className="text-[20px] font-bold text-[#24231F] tracking-tight leading-none truncate">
                    LeadFinder
                  </span>
                  <span className="text-[11px] text-[#8D8A80] font-medium tracking-wide mt-1 truncate">
                    Enterprise AI CRM
                  </span>
                </div>
              </Link>

              <div className="flex items-center gap-1.5 shrink-0">
                {/* Desktop/Tablet Collapse Button */}
                <button
                  type="button"
                  onClick={handleToggleCollapse}
                  aria-label="Collapse sidebar"
                  title="Collapse sidebar"
                  className="hidden lg:flex w-8 h-8 rounded-full bg-[#F7F6F2] hover:bg-[#F4F2ED] border border-[#EAE8E1] items-center justify-center text-[#77746B] hover:text-[#24231F] transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D65BB8]/40"
                >
                  <ChevronLeft className="w-4 h-4" strokeWidth={2} />
                </button>

                {/* Mobile Drawer Close Button */}
                <button
                  type="button"
                  onClick={() => setMobileOpen(false)}
                  aria-label="Close navigation drawer"
                  className="flex lg:hidden w-8 h-8 rounded-full bg-[#F7F6F2] hover:bg-[#F4F2ED] border border-[#EAE8E1] items-center justify-center text-[#77746B] hover:text-[#24231F] transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D65BB8]/40"
                >
                  <X className="w-4 h-4" strokeWidth={2} />
                </button>
              </div>
            </div>
          ) : (
            /* COLLAPSED HEADER: Centered logo mark with expand button below */
            <div className="flex flex-col items-center justify-center gap-3">
              <Link
                href="/dashboard"
                onClick={handleLinkClick}
                onMouseEnter={(e) => showCollapsedTooltip(e, 'LeadFinderAgent')}
                onMouseLeave={hideCollapsedTooltip}
                onFocus={(e) => showCollapsedTooltip(e, 'LeadFinderAgent')}
                onBlur={hideCollapsedTooltip}
                aria-label="LeadFinderAgent Home"
                className="flex items-center justify-center p-1 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D65BB8]/40"
              >
                {!logoError ? (
                  <img
                    src="/logo_mark.png?v=2"
                    alt="LeadFinderAgent"
                    className="w-9 h-9 object-contain transition-transform duration-200 hover:scale-105"
                    onError={() => setLogoError(true)}
                  />
                ) : (
                  <div className="w-9 h-9 rounded-xl bg-[#F0EDE7] border border-[#EAE8E1] flex items-center justify-center">
                    <Sparkles className="w-5 h-5 text-[#D65BB8]" />
                  </div>
                )}
              </Link>

              <button
                type="button"
                onClick={handleToggleCollapse}
                aria-label="Expand sidebar"
                onMouseEnter={(e) => showCollapsedTooltip(e, 'Expand sidebar')}
                onMouseLeave={hideCollapsedTooltip}
                onFocus={(e) => showCollapsedTooltip(e, 'Expand sidebar')}
                onBlur={hideCollapsedTooltip}
                className="w-8 h-8 rounded-full bg-[#F7F6F2] hover:bg-[#F4F2ED] border border-[#EAE8E1] flex items-center justify-center text-[#77746B] hover:text-[#24231F] transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D65BB8]/40"
              >
                <ChevronRight className="w-4 h-4" strokeWidth={2} />
              </button>
            </div>
          )}
        </div>

        {/* Navigation Section */}
        <nav
          className={cn(
            "flex-1 overflow-y-auto overflow-x-hidden hide-scrollbar py-2 transition-all duration-200",
            isCollapsed ? "px-3 space-y-2" : "px-4 space-y-4"
          )}
        >
          {allGroups.map((group, groupIndex) => {
            const isSectionCollapsed = collapsedSections[group.title] || false;

            return (
              <div key={group.title} className="space-y-1">
                {/* Category Header */}
                {!isCollapsed ? (
                  <button
                    type="button"
                    onClick={() => toggleSection(group.title)}
                    aria-expanded={!isSectionCollapsed}
                    className="w-full flex items-center justify-between px-3 pt-2 pb-1 group cursor-pointer text-left rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D65BB8]/40"
                  >
                    <span className="text-[13px] font-medium text-[#8D8A80] tracking-normal transition-colors duration-150 group-hover:text-[#24231F]">
                      {formatSectionLabel(group.title)}
                    </span>
                    <ChevronDown
                      className={cn(
                        "w-3.5 h-3.5 text-[#8D8A80]/60 opacity-0 group-hover:opacity-100 transition-all duration-200 shrink-0",
                        isSectionCollapsed && "-rotate-90 opacity-100"
                      )}
                    />
                  </button>
                ) : (
                  /* In Collapsed mode: subtle centered divider between groups */
                  groupIndex > 0 ? (
                    <div className="w-7 h-px bg-[#EAE8E1] my-2 mx-auto" aria-hidden="true" />
                  ) : null
                )}

                {/* Items in Category */}
                {(!isSectionCollapsed || isCollapsed) && (
                  <div className="space-y-1">
                    {group.items.map((item) => {
                      const allHrefs = allGroups.flatMap(g => g.items.map(i => i.href));
                      const isExact = pathname === item.href;
                      const isPrefix = !isExact && item.href !== '/dashboard' && pathname?.startsWith(item.href + '/');
                      const hasMoreSpecificMatch = isPrefix && allHrefs.some(
                        href => href !== item.href && href.startsWith(item.href + '/') && pathname?.startsWith(href)
                      );
                      const isActive = isExact || (isPrefix && !hasMoreSpecificMatch);
                      const Icon = item.icon;

                      return (
                        <Link
                          key={item.name}
                          href={item.href}
                          onClick={handleLinkClick}
                          onMouseEnter={(e) => showCollapsedTooltip(e, item.name, item.status)}
                          onMouseLeave={hideCollapsedTooltip}
                          onFocus={(e) => showCollapsedTooltip(e, item.name, item.status)}
                          onBlur={hideCollapsedTooltip}
                          aria-label={isCollapsed ? item.name : undefined}
                          aria-current={isActive ? 'page' : undefined}
                          className={cn(
                            "relative group flex items-center transition-all duration-150 ease-out border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D65BB8]/40",
                            isCollapsed
                              ? "justify-center w-12 h-12 mx-auto rounded-[14px]"
                              : "justify-between h-[48px] px-3.5 rounded-[14px]",
                            isActive
                              ? "bg-[#F0EDE7] border-[#EAE8E1] text-[#D65BB8] shadow-[0_1px_2px_rgba(36,35,31,0.03)]"
                              : "border-transparent text-[#24231F] hover:bg-[#F4F2ED] hover:text-[#24231F]"
                          )}
                        >
                          <div className={cn(
                            "flex items-center min-w-0",
                            isCollapsed ? "justify-center" : "gap-3.5"
                          )}>
                            <Icon
                              className={cn(
                                "w-[21px] h-[21px] shrink-0 transition-colors duration-150",
                                isActive
                                  ? "text-[#D65BB8]"
                                  : "text-[#77746B] group-hover:text-[#24231F]"
                              )}
                              strokeWidth={1.75}
                            />

                            {/* Item Label & Optional Status (Expanded Mode) */}
                            {!isCollapsed && (
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={cn(
                                    "text-[15px] font-medium truncate transition-colors duration-150",
                                    isActive
                                      ? "text-[#D65BB8]"
                                      : "text-[#24231F] group-hover:text-[#24231F]"
                                  )}
                                >
                                  {item.name}
                                </span>
                                {item.status && (
                                  <span
                                    className={cn(
                                      "text-[10.5px] font-medium px-2 py-0.5 rounded-full border shrink-0",
                                      item.status === 'Active'
                                        ? "bg-[#F7F6F2] text-[#77746B] border-[#EAE8E1]"
                                        : "bg-[#F7F6F2] text-[#8D8A80] border-[#EAE8E1]"
                                    )}
                                  >
                                    {item.status}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {/* Footer / User Profile & Sign Out */}
        <div
          className={cn(
            "border-t border-[#EAE8E1] pt-3 pb-4 mt-auto shrink-0 bg-[#FDFCF9] transition-all duration-200",
            isCollapsed ? "px-3" : "px-4"
          )}
        >
          {/* User Profile Card */}
          <Link
            href="/dashboard/settings"
            onClick={handleLinkClick}
            onMouseEnter={(e) => showCollapsedTooltip(e, `${displayEmail} (${displayRole})`)}
            onMouseLeave={hideCollapsedTooltip}
            onFocus={(e) => showCollapsedTooltip(e, `${displayEmail} (${displayRole})`)}
            onBlur={hideCollapsedTooltip}
            aria-label={isCollapsed ? `${displayEmail} (${displayRole})` : undefined}
            className={cn(
              "group rounded-[14px] bg-[#F7F6F2] hover:bg-[#F4F2ED] border border-[#EAE8E1] transition-all duration-150 flex items-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D65BB8]/40",
              isCollapsed
                ? "w-12 h-12 mx-auto justify-center p-1"
                : "justify-between px-3 py-2.5 gap-2.5"
            )}
          >
            <div className={cn(
              "flex items-center min-w-0",
              isCollapsed ? "justify-center" : "gap-2.5"
            )}>
              {/* Avatar circle with online status badge */}
              <div className="w-8 h-8 rounded-full bg-[#24231F] text-[#FDFCF9] font-semibold flex items-center justify-center text-xs relative shrink-0">
                {userProfile?.avatar ? (
                  <img src={userProfile.avatar} alt="Profile" className="w-full h-full rounded-full object-cover" />
                ) : (
                  <span>{initialLetter}</span>
                )}
                <span className="absolute bottom-0 right-0 w-2 h-2 bg-emerald-500 rounded-full border border-[#FDFCF9]" />
              </div>

              {/* User Email & Role */}
              {!isCollapsed && (
                <div className="flex flex-col min-w-0 leading-tight">
                  <span className="text-[13.5px] font-medium text-[#24231F] truncate">
                    {displayEmail}
                  </span>
                  <span className="text-[11.5px] text-[#8D8A80] capitalize font-normal mt-0.5 truncate">
                    {displayRole}
                  </span>
                </div>
              )}
            </div>

            {!isCollapsed && (
              <ChevronRight className="w-4 h-4 text-[#8D8A80] group-hover:text-[#24231F] group-hover:translate-x-0.5 transition-all duration-150 shrink-0" />
            )}
          </Link>

          {/* Sign Out Button */}
          <button
            type="button"
            onClick={logout}
            onMouseEnter={(e) => showCollapsedTooltip(e, 'Sign out')}
            onMouseLeave={hideCollapsedTooltip}
            onFocus={(e) => showCollapsedTooltip(e, 'Sign out')}
            onBlur={hideCollapsedTooltip}
            aria-label={isCollapsed ? 'Sign out' : undefined}
            className={cn(
              "rounded-[14px] bg-[#F7F6F2] hover:bg-[#F4F2ED] border border-[#EAE8E1] text-[#77746B] hover:text-[#24231F] font-medium text-[14px] flex items-center justify-center gap-2.5 transition-all duration-150 active:scale-[0.98] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#D65BB8]/40",
              isCollapsed ? "w-12 h-12 mx-auto mt-2" : "w-full mt-2 h-[44px] px-4"
            )}
          >
            <LogOut className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} />
            {!isCollapsed && <span>Sign out</span>}
          </button>
        </div>
      </aside>

      {/* Floating Tooltip for Collapsed Mode (rendered outside overflow-x-hidden) */}
      {isCollapsed && tooltip && (
        <div
          role="tooltip"
          style={{ top: tooltip.top, left: tooltip.left }}
          className="fixed -translate-y-1/2 px-3 py-1.5 bg-[#24231F] text-[#FDFCF9] text-xs font-medium rounded-lg shadow-[0_4px_12px_rgba(36,35,31,0.16)] pointer-events-none z-[100] whitespace-nowrap flex items-center gap-1.5 transition-opacity duration-150"
        >
          <span>{tooltip.label}</span>
          {tooltip.status && (
            <span className="text-[10px] text-[#D65BB8] font-medium">
              ({tooltip.status})
            </span>
          )}
          <div className="absolute right-full top-1/2 -translate-y-1/2 border-4 border-transparent border-r-[#24231F]" />
        </div>
      )}
    </>
  );
}
