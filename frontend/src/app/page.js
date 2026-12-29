import { LandingNavbar } from '@/components/landing/navbar';
import { Hero } from '@/components/landing/hero';
import { Features } from '@/components/landing/features';
import { ProductShowcase, WorkflowSection } from '@/components/landing/product';
import { Technology } from '@/components/landing/technology';
import { Roles } from '@/components/landing/roles';
import { About, Overview } from '@/components/landing/project';
import { Team } from '@/components/landing/team';
import { Contact, FAQ, FinalCTA, Footer } from '@/components/landing/closing';
import { SplashScreen } from '@/components/landing/splash-screen';
import './landing.css';

export default function HomePage() {
  return <div className="landing" id="home">
    <a href="#landing-main" className="landing-skip">Skip to content</a>
    <LandingNavbar />
    <main id="landing-main">
      <Hero />
      <Overview />
      <Features />
      <WorkflowSection />
      <ProductShowcase />
      <Technology />
      <Roles />
      <About />
      <Team />
      <Contact />
      <FAQ />
      <FinalCTA />
    </main>
    <Footer />
    <SplashScreen />
  </div>;
}
