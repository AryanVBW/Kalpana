'use client';

import React from 'react';
import './ShinyText.css';

interface ShinySelectProps {
  value: string;
  onChange: (e: React.ChangeEvent<HTMLSelectElement>) => void;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
  speed?: number;
}

const ShinySelect: React.FC<ShinySelectProps> = ({ 
  value, 
  onChange, 
  className = '', 
  style, 
  children, 
  speed = 3 
}) => {
  const animationDuration = `${speed}s`;

  return (
    <div className="relative inline-block">
      <select
        value={value}
        onChange={onChange}
        className={`shiny-text ${className}`}
        style={{
          ...style,
          animationDuration,
          background: 'linear-gradient(120deg, rgba(255, 255, 255, 0) 40%, rgba(255, 255, 255, 0.8) 50%, rgba(255, 255, 255, 0) 60%)',
          backgroundSize: '200% 100%',
          WebkitBackgroundClip: 'text',
          backgroundClip: 'text',
          animation: `shine ${animationDuration} linear infinite`
        }}
      >
        {children}
      </select>
    </div>
  );
};

export default ShinySelect;