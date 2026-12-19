import './globals.css';

export const metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || 'https://story-graph-three.vercel.app'),
  title: "Story Map · Test a big decision before you have to live with it",
  description: "A 10-minute writing exercise to break tunnel vision.",
  openGraph: {
    title: "Story Map · Test a big decision before you have to live with it",
    description: "A 10-minute writing exercise to break tunnel vision.",
    type: "website",
  },
  twitter: { card: 'summary_large_image' },
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Gilda+Display&family=Josefin+Sans:wght@600&family=Lato:ital,wght@0,400;0,700;1,400&family=Libre+Franklin:wght@800&display=swap"
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
