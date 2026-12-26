import React from 'react';

interface BrandLogoProps {
  size?: number;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({ size = 40 }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 128 128"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-label="شعار علاوات وترفيعات قطاع الاعلام"
    style={{ flexShrink: 0 }}
  >
    <rect width="128" height="128" rx="28" fill="#0F2B46" />
    <rect x="8" y="8" width="112" height="112" rx="22" stroke="rgba(255,255,255,0.14)" strokeWidth="2" />
    <path
      d="M64 20L96 33V61C96 82.5 82 99 64 108C46 99 32 82.5 32 61V33L64 20Z"
      fill="#153B5E"
      stroke="#C8A24B"
      strokeWidth="3.5"
      strokeLinejoin="round"
    />
    <rect x="46" y="69" width="9" height="17" rx="2" fill="#E6EEF6" />
    <rect x="59.5" y="56" width="9" height="30" rx="2" fill="#E6EEF6" />
    <rect x="73" y="43" width="9" height="43" rx="2" fill="#18A37E" />
    <path
      d="M45 53L60 39L72 47L85 34"
      stroke="#C8A24B"
      strokeWidth="3.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);
