import { useId } from 'react';
import { motion } from 'motion/react';

type SparkTrend = 'up' | 'down' | 'stable';

interface SparklineProps {
  values: number[];
  trend: SparkTrend;
  className?: string;
  width?: number;
  height?: number;
}

export function Sparkline({
  values,
  trend,
  className,
  width = 80,
  height = 28,
}: SparklineProps) {
  const uid = useId().replace(/:/g, '');
  const pad = 3;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;

  const points = values.map((value, index) => {
    const x = pad + (index / Math.max(1, values.length - 1)) * (width - pad * 2);
    const y = pad + (1 - (value - min) / range) * (height - pad * 2);
    return { x, y };
  });

  const line = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');
  const area = `${line} L ${width - pad} ${height - pad} L ${pad} ${height - pad} Z`;

  const color = trend === 'up' ? '#157A3D' : trend === 'down' ? '#B91C1C' : '#4A594E';
  const gradientId = `spark-${uid}`;
  const last = points[points.length - 1];

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.3" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <motion.path
        d={area}
        fill={`url(#${gradientId})`}
        initial={{ opacity: 0 }}
        whileInView={{ opacity: 1 }}
        viewport={{ once: true }}
        transition={{ duration: 0.6 }}
      />
      <motion.path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={{ pathLength: 0 }}
        whileInView={{ pathLength: 1 }}
        viewport={{ once: true }}
        transition={{ duration: 0.9, ease: 'easeOut' }}
      />
      <motion.circle
        cx={last.x}
        cy={last.y}
        r={2.6}
        fill={color}
        initial={{ scale: 0 }}
        whileInView={{ scale: 1 }}
        viewport={{ once: true }}
        transition={{ delay: 0.6, type: 'spring', stiffness: 300, damping: 15 }}
      />
    </svg>
  );
}
