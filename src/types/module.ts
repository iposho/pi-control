import type React from 'react';
import type {LucideIcon} from 'lucide-react';

export interface AppModule {
  id: string;
  title: string;
  icon: LucideIcon;
  Widget: React.FC;
  /** Ещё плитки на главной от того же раздела — когда в нём две независимые темы. */
  extraWidgets?: React.FC[];
  Screen: React.FC;
}
