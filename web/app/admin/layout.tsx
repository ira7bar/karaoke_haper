/** The public site is in Hebrew; the admin page is in English. */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <div lang="en" dir="ltr">{children}</div>;
}
