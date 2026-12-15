'use client';

import { useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Loader2, Users, IndianRupee, TrendingUp, BarChart3, MessageCircle } from 'lucide-react';
import { formatINR } from '@/lib/utils/format-currency';
import { Bar, Pie, Line } from 'react-chartjs-2';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  ArcElement,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend,
} from 'chart.js';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  ArcElement,
  PointElement,
  LineElement,
  Title,
  Tooltip,
  Legend
);

interface SegmentAnalyticsProps {
  segmentId: string;
}

interface AnalyticsData {
  customerCount: number;
  totalRevenue: number;
  averageOrderValue: number;
  topLocations: Array<{ location: string; count: number }>;
  customerDistribution: Array<{ label: string; value: number }>;
  revenueTrend: Array<{ date: string; revenue: number }>;
  engagementRate: number;
  growthTrend: number | null;
  totalOrders?: number;
  engagement?: Engagement | null;
}

interface EngagementCounts {
  sent: number;
  delivered: number;
  read: number;
  clicked: number;
  failed: number;
  attributedOrders: number;
  attributedRevenue: number;
}

interface Engagement extends EngagementCounts {
  bySource: { campaigns: EngagementCounts; journeys: EngagementCounts };
}

const pct = (part?: number, whole?: number) =>
  whole ? `${(((part ?? 0) / whole) * 100).toFixed(1)}%` : '—';

export function SegmentAnalytics({ segmentId }: SegmentAnalyticsProps) {
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadAnalytics();
  }, [segmentId]);

  const loadAnalytics = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/segments/${segmentId}/analytics`);
      if (!res.ok) throw new Error('Failed to load analytics');
      const result = await res.json();
      setData(result.analytics);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load analytics');
    } finally {
      setIsLoading(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center p-8">
        <Loader2 className="h-8 w-8 animate-spin" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-4 bg-red-50 border border-red-200 rounded-lg text-red-700">
        {error}
      </div>
    );
  }

  if (!data) {
    return (
      <div className="p-4 text-gray-600">
        No analytics data available
      </div>
    );
  }

  const engagement = data.engagement ?? null;

  const locationChartData = {
    labels: data.topLocations.slice(0, 5).map(l => l.location),
    datasets: [
      {
        label: 'Customers',
        data: data.topLocations.slice(0, 5).map(l => l.count),
        backgroundColor: 'rgba(59, 130, 246, 0.5)',
        borderColor: 'rgba(59, 130, 246, 1)',
        borderWidth: 1,
      },
    ],
  };

  const distributionChartData = {
    labels: data.customerDistribution.map(d => d.label),
    datasets: [
      {
        data: data.customerDistribution.map(d => d.value),
        backgroundColor: [
          'rgba(59, 130, 246, 0.8)',
          'rgba(16, 185, 129, 0.8)',
          'rgba(245, 158, 11, 0.8)',
          'rgba(239, 68, 68, 0.8)',
          'rgba(139, 92, 246, 0.8)',
        ],
      },
    ],
  };

  const revenueTrendData = {
    labels: data.revenueTrend.map(t => t.date),
    datasets: [
      {
        label: 'Attributed revenue (₹)',
        data: data.revenueTrend.map(t => t.revenue),
        borderColor: 'rgba(16, 185, 129, 1)',
        backgroundColor: 'rgba(16, 185, 129, 0.1)',
        tension: 0.4,
      },
    ],
  };

  return (
    <div className="space-y-6">
      {/* Revenue & customers */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Total Customers</CardTitle>
            <Users className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{data.customerCount.toLocaleString('en-IN')}</div>
            <p className="text-xs text-muted-foreground">
              {typeof data.growthTrend === 'number'
                ? `${data.growthTrend > 0 ? '+' : ''}${data.growthTrend.toFixed(1)}% from last period`
                : 'Current members'}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium" title="Total Shopify spend of current members">Lifetime spend</CardTitle>
            <IndianRupee className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{formatINR(data.totalRevenue)}</div>
            <p className="text-xs text-muted-foreground">
              {(data.totalOrders ?? 0).toLocaleString('en-IN')} orders · AOV {formatINR(data.averageOrderValue)}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium" title="Orders placed within 72h of clicking a WhatsApp message (campaigns + journeys)">Attributed revenue</CardTitle>
            <TrendingUp className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{formatINR(engagement?.attributedRevenue ?? 0)}</div>
            <p className="text-xs text-muted-foreground">
              {(engagement?.attributedOrders ?? 0).toLocaleString('en-IN')} orders from WhatsApp
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Ordering customers</CardTitle>
            <BarChart3 className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{data.engagementRate.toFixed(1)}%</div>
            <p className="text-xs text-muted-foreground">Members with at least one order</p>
          </CardContent>
        </Card>
      </div>

      {/* WhatsApp engagement */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MessageCircle className="h-4 w-4 text-muted-foreground" />
            WhatsApp engagement
          </CardTitle>
          <CardDescription>
            All WhatsApp messages sent to current members · Campaigns {(engagement?.bySource.campaigns.sent ?? 0).toLocaleString('en-IN')} · Journeys {(engagement?.bySource.journeys.sent ?? 0).toLocaleString('en-IN')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
            {[
              { label: 'Sent', value: engagement?.sent ?? 0, rate: null },
              { label: 'Delivered', value: engagement?.delivered ?? 0, rate: pct(engagement?.delivered, engagement?.sent) },
              { label: 'Read', value: engagement?.read ?? 0, rate: pct(engagement?.read, engagement?.sent) },
              { label: 'Clicked', value: engagement?.clicked ?? 0, rate: pct(engagement?.clicked, engagement?.sent) },
              { label: 'Failed', value: engagement?.failed ?? 0, rate: null },
            ].map(item => (
              <div key={item.label} className="rounded-lg border bg-gray-50 p-3">
                <div className="text-xs text-muted-foreground">{item.label}</div>
                <div className="mt-1 text-xl font-semibold tabular-nums">{item.value.toLocaleString('en-IN')}</div>
                {item.rate !== null && <div className="text-xs text-muted-foreground">{item.rate}</div>}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Charts */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Top Locations */}
        <Card>
          <CardHeader>
            <CardTitle>Top Locations</CardTitle>
            <CardDescription>Customer distribution by location</CardDescription>
          </CardHeader>
          <CardContent>
            {data.topLocations.length > 0 ? (
              <Bar
                data={locationChartData}
                options={{
                  responsive: true,
                  plugins: {
                    legend: {
                      display: false,
                    },
                  },
                }}
              />
            ) : (
              <p className="text-sm text-muted-foreground">No location data available</p>
            )}
          </CardContent>
        </Card>

        {/* Customer Distribution */}
        <Card>
          <CardHeader>
            <CardTitle>Customer Distribution</CardTitle>
            <CardDescription>Segment breakdown</CardDescription>
          </CardHeader>
          <CardContent>
            {data.customerDistribution.length > 0 ? (
              <Pie
                data={distributionChartData}
                options={{
                  responsive: true,
                  plugins: {
                    legend: {
                      position: 'bottom',
                    },
                  },
                }}
              />
            ) : (
              <p className="text-sm text-muted-foreground">No distribution data available</p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Revenue Trend */}
      <Card>
        <CardHeader>
          <CardTitle>Attributed revenue trend</CardTitle>
          <CardDescription>Revenue from WhatsApp-attributed orders, last 6 months</CardDescription>
        </CardHeader>
        <CardContent>
          {data.revenueTrend.length > 0 ? (
            <Line
              data={revenueTrendData}
              options={{
                responsive: true,
                plugins: {
                  legend: {
                    display: true,
                  },
                },
                scales: {
                  y: {
                    beginAtZero: true,
                    ticks: { callback: (value) => formatINR(Number(value)) },
                  },
                },
              }}
            />
          ) : (
            <p className="text-sm text-muted-foreground">No revenue trend data available</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

