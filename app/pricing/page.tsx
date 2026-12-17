import React from 'react';
import Link from 'next/link';
import Header from '@/components/layout/Header';
import Footer from '@/components/layout/Footer';
import PlanCards from '@/components/pricing/PlanCards';
import PlanNotes from '@/components/pricing/PlanNotes';
import { PLANS, EXTRA_SESSION_PRICE, ENTERPRISE_SESSION_PRICE_RANGE, formatMoney } from '@/lib/plans';
import ScrollReveal from '@/components/ui/ScrollReveal';
import type { Metadata } from 'next';
import { getBreadcrumbSchema } from '@/lib/schema';

export const metadata: Metadata = {
  title: 'Pricing & Plans',
  description: `Simple, transparent pricing for AI-powered oral exams. Free trial, then from ${formatMoney(PLANS.basic.priceMonthly ?? 0)} per month.`,
  alternates: {
    canonical: '/pricing',
  },
};

export default function PricingPage() {
  const breadcrumbSchema = getBreadcrumbSchema([
    { name: 'Home', item: '/' },
    { name: 'Pricing', item: '/pricing' },
  ]);

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbSchema) }}
      />
      <Header />
      <main>
        <section className="py-20 px-4 sm:px-6 lg:px-8">
          <div className="max-w-7xl mx-auto">
            <ScrollReveal>
              <div className="text-center mb-12">
                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-light-mint/20 border border-primary-teal/30 mb-6">
                  <span className="text-sm font-medium text-primary-teal">Pricing &amp; Plans</span>
                </div>
                <h1 className="text-4xl md:text-5xl font-bold font-poppins text-deep-teal dark:text-white mb-4">
                  Simple, Transparent Pricing
                </h1>
                <p className="text-lg text-text-dark/70 dark:text-light-mint/70 max-w-2xl mx-auto">
                  Plans are priced per month by the number of AI oral sessions you need. MCQ exams are never counted as sessions.
                </p>
              </div>
            </ScrollReveal>

            <PlanCards />
            <PlanNotes />

            {/* FAQ */}
            <div className="max-w-3xl mx-auto mt-24">
              <h2 className="text-3xl font-bold font-poppins text-deep-teal dark:text-white text-center mb-10">
                Frequently Asked Questions
              </h2>
              <div className="space-y-4">
                {[
                  {
                    q: 'Do I need a credit card for the free plan?',
                    a: `No. The Free plan includes a one-time trial of ${PLANS.free.includedAiSessions} AI oral sessions (not monthly) and requires no payment details.`,
                  },
                  {
                    q: 'What counts as an AI oral session?',
                    a: 'One student attempt at an audio, video or AI-graded exam. MCQ attempts are not counted.',
                  },
                  {
                    q: 'How do I upgrade or change plan?',
                    a: 'Online payment is not available yet. Contact us and we will switch your plan manually.',
                  },
                  {
                    q: 'What happens when I run out of AI sessions?',
                    a: `You can upgrade to a bigger plan, or add extra AI sessions at ${formatMoney(EXTRA_SESSION_PRICE)} each. Contact us to arrange it.`,
                  },
                  {
                    q: 'Is there a discount for schools and universities?',
                    a: `Yes. The Enterprise / Institutions plan uses custom pricing, with volume pricing of ${formatMoney(ENTERPRISE_SESSION_PRICE_RANGE.min)} to ${formatMoney(ENTERPRISE_SESSION_PRICE_RANGE.max)} per AI session. Contact our sales team for a quote.`,
                  },
                ].map((faq, i) => (
                  <ScrollReveal key={i}>
                    <div className="bg-white dark:bg-dark-surface rounded-card-lg border border-primary-teal/10 shadow-sm p-6">
                      <h3 className="font-semibold font-poppins text-deep-teal dark:text-white mb-2">{faq.q}</h3>
                      <p className="text-text-dark/70 dark:text-light-mint/70">{faq.a}</p>
                    </div>
                  </ScrollReveal>
                ))}
              </div>
            </div>

            {/* CTA */}
            <div className="mt-24 bg-deep-teal rounded-card-lg p-10 md:p-16 text-center text-white relative overflow-hidden">
              <div className="absolute inset-0 hero-pattern opacity-30"></div>
              <div className="relative z-10">
                <h2 className="text-3xl md:text-4xl font-bold font-poppins mb-4">Ready to transform your assessments?</h2>
                <p className="text-light-mint/80 max-w-xl mx-auto mb-8">
                  Join thousands of educators who have already made the switch to AI-powered oral exams.
                </p>
                <Link
                  href="/signup"
                  className="inline-flex items-center gap-2 px-8 py-4 rounded-card bg-primary-teal text-white font-semibold text-lg hover:bg-light-mint transition-all duration-200 shadow-lg"
                >
                  Get Started Free
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
                  </svg>
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}
