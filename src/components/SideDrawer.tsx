import React from 'react';
import {
  Award,
  BookOpen,
  Download,
  FileText,
  HelpCircle,
  Info,
  LogOut,
  PhoneCall,
  Receipt,
  Scale,
  Settings,
  Shield,
  User,
  X,
} from 'lucide-react';
import { ActiveScreen, User as UserType } from '../types';
import { BrandMark, StudentAvatar } from './BrandMark';

interface SideDrawerProps {
  open: boolean;
  user: UserType;
  onClose: () => void;
  onNavigate: (screen: ActiveScreen) => void;
  onLogout: () => void;
}

export const SideDrawer: React.FC<SideDrawerProps> = ({ open, user, onClose, onNavigate, onLogout }) => {
  if (!open) return null;

  // Exact 13 menu items in exact order:
  // 1. My Profile
  // 2. My Downloads
  // 3. Purchase History
  // 4. My Courses
  // 5. Certificates
  // 6. Study Materials
  // 7. Help & Support
  // 8. Contact Us
  // 9. About Prime Study
  // 10. Settings
  // 11. Privacy Policy
  // 12. Terms & Conditions
  // 13. Logout
  const menuItems: Array<{
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    action: () => void;
    danger?: boolean;
  }> = [
    { label: 'My Profile', icon: User, action: () => onNavigate({ name: 'profile' }) },
    { label: 'My Downloads', icon: Download, action: () => onNavigate({ name: 'downloads' }) },
    { label: 'Purchase History', icon: Receipt, action: () => onNavigate({ name: 'purchases' }) },
    { label: 'My Courses', icon: BookOpen, action: () => onNavigate({ name: 'my_library', initialTab: 0 }) },
    { label: 'Certificates', icon: Award, action: () => onNavigate({ name: 'certificates' }) },
    { label: 'Study Materials', icon: FileText, action: () => onNavigate({ name: 'study_materials_hub' }) },
    { label: 'Help & Support', icon: HelpCircle, action: () => onNavigate({ name: 'help_support' }) },
    { label: 'Contact Us', icon: PhoneCall, action: () => onNavigate({ name: 'contact_us' }) },
    { label: 'About Prime Study', icon: Info, action: () => onNavigate({ name: 'about' }) },
    { label: 'Settings', icon: Settings, action: () => onNavigate({ name: 'settings' }) },
    { label: 'Privacy Policy', icon: Shield, action: () => onNavigate({ name: 'privacy_policy' }) },
    { label: 'Terms & Conditions', icon: Scale, action: () => onNavigate({ name: 'terms' }) },
    { label: 'Logout', icon: LogOut, action: onLogout, danger: true },
  ];

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-black/60 backdrop-blur-xs" onClick={onClose} aria-hidden="true" />
      <aside className="relative z-10 w-80 max-w-[85vw] bg-[#0A192F] text-white h-full flex flex-col border-l border-white/10 shadow-2xl">
        {/* Drawer Header */}
        <div className="p-5 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <BrandMark size="sm" />
            <div>
              <div className="font-display text-sm font-bold tracking-wide text-white">Prime Study</div>
              <div className="text-[11px] text-amber-400">Class 10th</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close navigation menu"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-300 hover:text-white hover:bg-white/10"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Student Identity Strip */}
        <div className="px-5 py-4 bg-[#112240] border-b border-white/10 flex items-center gap-3">
          <StudentAvatar fullName={user.fullName} avatarUrl={user.avatarUrl} size="md" />
          <div className="min-w-0">
            <div className="font-semibold text-sm text-white truncate">{user.fullName}</div>
            <div className="text-xs text-slate-300 tabular-nums">
              {user.role === 'admin' ? 'Admin (Owner)' : `+91 ${user.mobile}`}
            </div>
            <div className="text-[11px] text-amber-400 font-mono mt-0.5">{user.studentCode}</div>
          </div>
        </div>

        {/* Exact 13 Menu Items */}
        <div className="flex-1 overflow-y-auto py-2 px-3">
          {menuItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                type="button"
                onClick={() => {
                  onClose();
                  item.action();
                }}
                className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl flex items-center gap-3 text-left text-sm font-medium transition-colors ${
                  item.danger
                    ? 'text-red-400 hover:bg-red-500/10 mt-2 border-t border-white/10 pt-3 rounded-t-none'
                    : 'text-slate-200 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${item.danger ? 'text-red-400' : 'text-amber-400'}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      </aside>
    </div>
  );
};
