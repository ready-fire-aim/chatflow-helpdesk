export default function SettingsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <div className="flex h-full w-full overflow-hidden">{children}</div>;
}

