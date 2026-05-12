defmodule PayrollWeb.ComplianceController do
  use PayrollWeb, :controller

  @doc """
  Returns a curated, dated summary of labour-law topics relevant to Indian
  SMBs (Haryana focus, since that's where most of our launch customers
  operate). Hyperlinks point to the official source so readers can verify.
  """
  def index(conn, _params) do
    json(conn, %{
      data: %{
        last_reviewed: "2026-04-01",
        state_focus: "Haryana",
        sections: sections()
      }
    })
  end

  defp sections do
    [
      %{
        id: "shop-establishment",
        title: "Shop & Establishment Act (Haryana)",
        summary:
          "All shops and commercial establishments in Haryana with one or more employees must register under the Punjab Shops & Commercial Establishments Act, 1958 (as adopted by Haryana). Registration is now done online via Haryana's Single Window. Renewal is required when changing address, manager, or category, and you must display the certificate on the premises.",
        bullets: [
          "Working hours capped at 48/week and 9/day; weekly off compulsory.",
          "Overtime pay at 2× ordinary wage rate.",
          "Female employees: not required to work between 8 PM and 7 AM unless mutually agreed and safety provisions are in place.",
          "Annual leave: 1 day for every 20 days worked (paid)."
        ],
        sources: [
          %{
            label: "Haryana Labour Department — Shops & Establishment portal",
            url: "https://hrylabour.gov.in/"
          },
          %{
            label: "Haryana Single Window Portal (registration)",
            url: "https://saralharyana.gov.in/"
          }
        ]
      },
      %{
        id: "minimum-wages",
        title: "Minimum Wages — Haryana",
        summary:
          "Haryana revises minimum wages quarterly via DA notifications. Applicable rates differ by skill category (unskilled / semi-skilled / skilled / highly-skilled) and zone. Always pay the latest gazetted minimum — falling short attracts penalties under the Minimum Wages Act, 1948.",
        bullets: [
          "Verify the latest DA-revised rate before each pay run (commonly updated Jan, Apr, Jul, Oct).",
          "Publish wage rates in your office in the local language.",
          "Maintain wage registers and slips as prescribed."
        ],
        sources: [
          %{
            label: "Haryana minimum-wage notifications",
            url: "https://hrylabour.gov.in/content/notifications"
          },
          %{
            label: "Ministry of Labour & Employment — Minimum Wages",
            url: "https://labour.gov.in/minimum-wages"
          }
        ]
      },
      %{
        id: "epf",
        title: "Employees' Provident Fund (EPF)",
        summary:
          "Mandatory for establishments employing 20+ persons. Both employer and employee contribute 12% of basic + DA. Employer's 12% splits into 8.33% to EPS (capped at ₹15,000 wages → max ₹1,250) and the rest to EPF. Returns and challans are filed monthly via the EPFO Unified Portal.",
        bullets: [
          "Universal Account Number (UAN) is portable across employers.",
          "Statutory wage ceiling for compulsory coverage is ₹15,000/month basic+DA.",
          "Late deposits attract interest under §7Q and damages under §14B."
        ],
        sources: [
          %{
            label: "EPFO Unified Member Portal",
            url: "https://unifiedportal-mem.epfindia.gov.in/"
          },
          %{
            label: "EPF & MP Act, 1952",
            url: "https://labour.gov.in/sites/default/files/EPF_MP_ACT_1952.pdf"
          }
        ]
      },
      %{
        id: "esic",
        title: "Employees' State Insurance (ESIC)",
        summary:
          "Applicable to non-seasonal factories and establishments employing 10+ (some states 20+) where any employee earns ≤ ₹21,000/month gross (₹25,000 for persons with disabilities). Employee contribution is 0.75%, employer 3.25%. Provides medical, sickness, maternity, and disablement benefits.",
        bullets: [
          "Wage-ceiling check is per-employee, not per-establishment.",
          "Returns: monthly contribution by 15th of next month.",
          "Employees and dependants get cashless medical care at ESI hospitals."
        ],
        sources: [
          %{
            label: "ESIC Portal",
            url: "https://www.esic.gov.in/"
          }
        ]
      },
      %{
        id: "professional-tax",
        title: "Professional Tax",
        summary:
          "Haryana does NOT levy professional tax on individuals — unlike Maharashtra, Karnataka, West Bengal, Telangana, etc. If your employees are based in another state, deduct the PT applicable in that state.",
        bullets: [
          "Verify state of work, not state of head office.",
          "Common PT in Karnataka: ₹200/month for salary > ₹15,000.",
          "Maharashtra: graded slab up to ₹2,500/year (₹200/month, ₹300 in Feb)."
        ],
        sources: [
          %{
            label: "Karnataka PT",
            url: "https://www.karnataka.gov.in/"
          },
          %{
            label: "Maharashtra PT",
            url: "https://mahagst.gov.in/en/profession-tax"
          }
        ]
      },
      %{
        id: "tds",
        title: "TDS on Salary (Section 192)",
        summary:
          "Employer must deduct income tax monthly based on the employee's projected annual income, using the regime they choose (new is default from FY 2023-24). Default to new regime unless the employee submits Form 12BB declaring deductions under the old regime.",
        bullets: [
          "Quarterly TDS returns: Form 24Q.",
          "Form 16 issued to employees by 15 June following the FY.",
          "Provide a tax-projection (the Tax Deductions screen does this)."
        ],
        sources: [
          %{
            label: "Income Tax Portal (TDS section)",
            url: "https://www.incometax.gov.in/iec/foportal/help/tds-faqs"
          }
        ]
      },
      %{
        id: "gratuity",
        title: "Payment of Gratuity Act, 1972",
        summary:
          "Payable to employees who complete ≥ 5 years of continuous service (relaxed to 4 years 240 days in some HCs). Formula: (last drawn basic + DA) × 15/26 × completed years. Maximum ceiling: ₹20,00,000.",
        bullets: [
          "5-year minimum waived in case of death or disablement.",
          "Employer must take group gratuity insurance with LIC or approved insurer (where applicable).",
          "Gratuity is tax-free up to ceiling for non-government employees."
        ],
        sources: [
          %{
            label: "Payment of Gratuity Act",
            url: "https://labour.gov.in/sites/default/files/the_payment_of_gratuity_act_1972.pdf"
          }
        ]
      },
      %{
        id: "maternity-bonus",
        title: "Maternity Benefit & Bonus",
        summary:
          "Maternity Benefit Act: 26 weeks paid leave for first two children, 12 weeks for the third onwards. Adoption/commissioning mother: 12 weeks. Establishments with 50+ employees must provide a creche.",
        bullets: [
          "Bonus Act, 1965: minimum 8.33% bonus for employees earning ≤ ₹21,000/month, payable within 8 months of FY end.",
          "Calculated on basic + DA, capped at ₹7,000 or minimum wage (whichever higher)."
        ],
        sources: [
          %{
            label: "Maternity Benefit Act",
            url: "https://labour.gov.in/sites/default/files/THE_MATERNITY_BENEFIT_ACT_1961_0.pdf"
          },
          %{
            label: "Payment of Bonus Act",
            url: "https://labour.gov.in/sites/default/files/the_payment_of_bonus_act_1965.pdf"
          }
        ]
      }
    ]
  end
end
