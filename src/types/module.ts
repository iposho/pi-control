import type React from 'react';
import type {LucideIcon} from 'lucide-react';

export interface AppModule {
  id: string;
  title: string;
  icon: LucideIcon;
  Widget: React.FC;
  Screen: React.FC;
}
