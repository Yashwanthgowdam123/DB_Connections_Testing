'use client';

import * as React from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { DashboardSummaryDTO } from '@/types';

export function OverviewCharts({
  trend,
}: {
  trend: DashboardSummaryDTO['availabilityTrend'];
}) {
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  const hasData = trend.some((d) => d.successful > 0 || d.failed > 0);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 sm:gap-6">
      <Card className="min-w-0">
        <CardHeader className="px-4 sm:px-6">
          <CardTitle>Project Availability Trend</CardTitle>
          <CardDescription>
            Observed daily check pass rate across the past 14 days from recorded executions.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-4 sm:p-6">
          {!mounted ? (
            <div className="h-[220px] sm:h-[260px] lg:h-[280px] w-full rounded-md bg-slate-100 dark:bg-slate-800/50 animate-pulse" />
          ) : !hasData ? (
            <div className="h-[220px] sm:h-[260px] lg:h-[280px] flex items-center justify-center text-center px-4 text-xs text-slate-500 dark:text-slate-400">
              No monitoring executions recorded in the past 14 days yet.
            </div>
          ) : (
            <div className="h-[220px] sm:h-[260px] lg:h-[280px] w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trend} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.25)" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    tickLine={false}
                    axisLine={false}
                    minTickGap={16}
                  />
                  <YAxis
                    domain={[0, 100]}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(v) => `${v}%`}
                  />
                  <Tooltip
                    formatter={(value) => [`${value}%`, 'Availability']}
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      border: '1px solid #1e293b',
                      borderRadius: '6px',
                      fontSize: '12px',
                      color: '#f8fafc',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="healthyRate"
                    stroke="#0f766e"
                    strokeWidth={2}
                    fill="#0f766e"
                    fillOpacity={0.14}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="min-w-0">
        <CardHeader className="px-4 sm:px-6">
          <CardTitle>Successful vs. Failed Checks</CardTitle>
          <CardDescription>
            Daily count of healthy database queries versus failed or degraded attempts.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-4 sm:p-6">
          {!mounted ? (
            <div className="h-[220px] sm:h-[260px] lg:h-[280px] w-full rounded-md bg-slate-100 dark:bg-slate-800/50 animate-pulse" />
          ) : !hasData ? (
            <div className="h-[220px] sm:h-[260px] lg:h-[280px] flex items-center justify-center text-center px-4 text-xs text-slate-500 dark:text-slate-400">
              Run a monitoring check to populate check outcome history.
            </div>
          ) : (
            <div className="h-[220px] sm:h-[260px] lg:h-[280px] w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={trend} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.25)" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    tickLine={false}
                    axisLine={false}
                    minTickGap={16}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      border: '1px solid #1e293b',
                      borderRadius: '6px',
                      fontSize: '12px',
                      color: '#f8fafc',
                    }}
                  />
                  <Bar
                    dataKey="successful"
                    name="Successful"
                    stackId="checks"
                    fill="#16a34a"
                    radius={[0, 0, 0, 0]}
                  />
                  <Bar
                    dataKey="failed"
                    name="Failed"
                    stackId="checks"
                    fill="#dc2626"
                    radius={[3, 3, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
