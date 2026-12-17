import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { MarketingHeader } from "@/app/(marketing)/_components/marketing-header";

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

describe("MarketingHeader", () => {
  it("uses root-relative anchors for section navigation", () => {
    render(<MarketingHeader />);

    const navigation = screen.getByRole("navigation", {
      name: "Marketing navigation",
    });

    expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute(
      "href",
      "/#home",
    );
    expect(
      navigation.querySelector('a[href="/#exercises"]'),
    ).toBeInTheDocument();
    expect(
      navigation.querySelector('a[href="/#programs"]'),
    ).toBeInTheDocument();
    expect(
      navigation.querySelector('a[href="/#progress"]'),
    ).toBeInTheDocument();
  });
});
