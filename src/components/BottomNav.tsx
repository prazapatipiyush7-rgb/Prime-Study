import React from 'react';
import { BookOpen, Home, Radio, User } from 'lucide-react';
import { MainTab } from '../types';

interface BottomNavProps {
  activeTab: MainTab;
  onSelect: (tab: MainTab) => void;
}

export const BottomNav: React.FC<BottomNavProps> = ({ activeTab, onSelect }) => {
  // Exact 4 main bottom navigation items in exact order:
  // 1. Home, 2. My Courses, 3. Live Classes, 4. Profile
  const items: Array<{ id: MainTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'my_courses', label: 'My Courses', icon: BookOpen },
    { id: 'live_classes', label: 'Live Classes', icon: Radio },
    { id: 'profile', label: 'Profile', icon: User },
  ];

  return (
    <nav
      aria-label="Primary Bottom Navigation"
      className="fixed bottom-0 left-0 right-0 w-full max-w-[100vw] z-40 bg-[#0A192F]/95 backdrop-blur-md border-t border-white/10 pb-safe overflow-hidden"
    >
      <div className="max-w-5xl mx-auto grid grid-cols-4 h-16 w-full">
        {items.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect(item.id)}
              className={`min-h-[44px] min-w-0 px-1 flex flex-col items-center justify-center gap-1 transition-colors relative ${
                isActive ? 'text-amber-400' : 'text-slate-400 hover:text-white'
              }`}
            >
              {isActive && <span className="absolute top-0 w-10 h-0.5 bg-amber-400 rounded-full" />}
              <Icon className="w-5 h-5 shrink-0" />
              <span className="text-[10px] sm:text-[11px] font-semibold tracking-tight truncate max-w-full">
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
