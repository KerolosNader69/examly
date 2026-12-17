import React from 'react';
import Link from 'next/link';
import Header from '@/components/layout/Header';
import Footer from '@/components/layout/Footer';
import PlanCards, { PRICING_CONTAINER } from '@/components/pricing/PlanCards';
import PlanNotes, { SessionDefinition } from '@/components/pricing/PlanNotes';
import { PLANS, describeSessionQuota, formatEgp } from '@/lib/plans';
import ScrollReveal from '@/components/ui/ScrollReveal';
import type { Metadata } from 'next';
import { getBreadcrumbSchema } from '@/lib/schema';

export const metadata: Metadata = {
  title: 'Pricing & Plans',
  description: `Simple, transparent pricing for AI-powered oral exams. Free plan, then from ${formatEgp(PLANS.starter.priceMonthlyEgp ?? 0)} per month.`,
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
          <div className={PRICING_CONTAINER}>
            <ScrollReveal>
              <div className="text-center mb-12">
                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-light-mint/20 border border-primary-teal/30 mb-6">
                  <span className="text-sm font-medium text-primary-teal">Pricing &amp; Plans</span>
                </div>
                <h1 className="text-4xl md:text-5xl font-bold font-poppins text-deep-teal dark:text-white mb-4">
                  Simple, Transparent Pricing
                </h1>
                <p className="text-lg text-text-dark/70 dark:text-light-mint/70 max-w-2xl mx-auto mb-6">
                  Teacher plans are priced per month by the number of sessions you need.
                </p>
                <div className="space-y-3">
                  <SessionDefinition />
                  <div className="bg-primary-teal/10 border border-primary-teal/20 rounded-card p-4 text-center max-w-2xl mx-auto">
                    <p className="text-sm font-semibold text-deep-teal dark:text-light-mint">
                      💡 All teachers get immediate free access. Contact our sales team for custom institutional deployments.
                    </p>
                  </div>
                </div>
              </div>
            </ScrollReveal>

            <PlanCards />
            <PlanNotes />

            {/* FAQ */}
            <div className="mt-24">
              <h2 className="text-3xl font-bold font-poppins text-deep-teal dark:text-white text-center mb-10">
                Frequently Asked Questions
              </h2>
              <div className="space-y-4">
                {[
                  {
                    q: 'Do I need a credit card for the free plan?',
                    a: `No. The Free plan includes ${describeSessionQuota('free')} and requires no payment details.`,
                  },
                  {
                    q: 'What counts as a session?',
                    a: 'One student taking one recorded (audio or video) exam. Retaking an exam counts as a new session. MCQ and essay exams do not use sessions.',
                  },
                  {
                    q: 'How do I upgrade or change plan?',
                    a: 'Online payment is not available yet. Contact us and we will switch your plan manually.',
                  },
                  {
                    q: 'What happens when I run out of sessions?',
                    a: 'New students cannot start recorded exams until your sessions reset on the 1st of the month (Cairo time) or you upgrade. Students who already started can finish. You are warned in your dashboard at 80%.',
                  },
                  {
                    q: 'Is there a discount for schools?',
                    a: 'Yes! The Schools & Universities plan is designed for schools and institutions with custom volume pricing. Contact our sales team for a quote.',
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
