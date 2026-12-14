import type { ReactNode } from 'react';
import './pill.css';

export function Pill({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <span className={`glass-pill ${className}`}>{children}</span>;
}
