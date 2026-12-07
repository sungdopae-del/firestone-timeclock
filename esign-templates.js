/* Starter staff documents (generated from esign/templates.js). Loaded once from the admin page. */
window.ESIGN_TEMPLATES = [
 {
  "code": "ESIGN",
  "sort": 1,
  "consent": true,
  "employerSig": false,
  "title": "Consent to Use Electronic Records and Signatures",
  "body": "\n<p><b>VZ Veterinary Service Inc, dba Firestone Animal Hospital</b> (\"the Hospital\") would like to give you employment documents and collect your signatures electronically, on the Hospital's iPad. Please read this before you decide.</p>\n<h3>1. This is your choice</h3>\n<p>Signing electronically is voluntary. It is <b>not</b> a condition of your job. If you prefer paper, tap <b>\"I prefer paper\"</b> below and the Hospital will give you the same documents on paper. Nothing bad happens if you choose paper, and there is no fee either way.</p>\n<h3>2. What this consent covers</h3>\n<p>This consent covers the onboarding and employment documents the Hospital shows you on the iPad, such as your offer letter, policy acknowledgments, the confidentiality agreement, and your contact information form. It stays in effect until you withdraw it. Some documents are always done on paper or on the official government form, for example Form I-9, Form W-4, Form DE 4, and government notices and pamphlets.</p>\n<h3>3. Your electronic signature</h3>\n<p>On the iPad you sign by entering your personal PIN, typing your full name, and signing with your finger. That electronic signature has the same legal effect as signing a paper document by hand. Keep your PIN private. If you think someone knows your PIN, tell the Hospital right away so it can be changed.</p>\n<h3>4. Copies</h3>\n<p>Right after you sign, you can print a copy or save it as a PDF from the iPad. You may also ask the Hospital at any time for a paper or PDF copy of anything you signed, free of charge.</p>\n<h3>5. Changing your mind</h3>\n<p>You may withdraw this consent at any time by telling Sung-Do Pae, DVM, President, in writing (a note, email, or text is fine). After that, the Hospital will use paper for new documents. Withdrawing does not undo documents you already signed electronically; they stay valid. If your phone number or email changes, tell the President.</p>\n<h3>6. What you need</h3>\n<p>The Hospital provides the iPad. To keep your own electronic copy, you need a phone, tablet, or computer that can open PDF files, or you can ask for a paper copy instead.</p>\n<h3>7. Confirm you can read this</h3>\n<p>Checking the box below confirms that you can open and read documents on this screen, which is the same way the other documents will be shown to you.</p>\n<p><b>I have read this notice. I agree to receive and sign my employment documents electronically, as described above.</b></p>",
  "fields": [
   {
    "key": "can_read",
    "label": "I can read this document on this screen.",
    "type": "check",
    "required": true
   }
  ]
 },
 {
  "code": "OFFER",
  "sort": 10,
  "employerSig": true,
  "title": "Offer Letter and At-Will Employment Acknowledgment",
  "body": "\n<p><b>VZ Veterinary Service Inc, dba Firestone Animal Hospital</b><br>7539 Firestone Blvd, Downey, CA 90241</p>\n<p>Date: {{e:letter_date}}</p>\n<p>Dear {{employee_name}},</p>\n<p>VZ Veterinary Service Inc (\"the Company\"), which is taking over operation of Firestone Animal Hospital, is pleased to offer you employment on the terms below. This is a new employment relationship with the Company. Any matters from your prior employment with the previous owner, including final wages and unused vacation, are handled by the previous owner.</p>\n<table class=\"terms\">\n<tr><th>Position</th><td>{{e:position}}</td></tr>\n<tr><th>Reports to</th><td>Sung-Do Pae, DVM, Medical Director</td></tr>\n<tr><th>Start date</th><td>{{e:start_date}}</td></tr>\n<tr><th>Classification</th><td>{{e:classification}}</td></tr>\n<tr><th>Schedule</th><td>{{e:schedule}}; expected hours: {{e:expected_hours}}</td></tr>\n<tr><th>Pay rate</th><td>{{e:pay_rate}}</td></tr>\n<tr><th>Pay schedule</th><td>{{e:pay_schedule}}; regular payday: {{e:payday}}</td></tr>\n<tr><th>Overtime</th><td>Paid as required by California law</td></tr>\n<tr><th>Paid sick leave</th><td>Provided as required by California law; details in the Notice to Employee and handbook</td></tr>\n<tr><th>Vacation / PTO, holidays, benefits</th><td>{{e:benefits}}</td></tr>\n</table>\n<p>The California minimum wage is $16.90 per hour in 2026 and rises to $17.40 per hour on January 1, 2027. Your rate will always be at least the applicable minimum wage.</p>\n<p><b>At-will employment.</b> Your employment is at will. You or the Company may end it at any time, with or without cause or notice. Only a written agreement signed by the Company's President can change the at-will relationship.</p>\n<p><b>Conditions.</b> This offer depends on completing Form I-9 employment eligibility verification and signing the Confidentiality, Client Data &amp; EHR Use Agreement. If your role requires a license or permit (for example RVT registration or a Veterinary Assistant Controlled Substance Permit), you must keep it current.</p>\n<p>This letter is not a contract of employment for any specific period of time, and nothing in it promises employment for a set term or limits termination to cause. Your pay, schedule, duties, and the Company's policies may change with notice as the law allows; your at-will status can change only as stated above. Your rate of pay and payday are also stated in the Notice to Employee (Labor Code 2810.5).</p>\n<p>We look forward to working with you.</p>\n<p>Sung-Do Pae, DVM, President, VZ Veterinary Service Inc</p>\n{{employer_signature}}\n<h3>Employee acceptance and acknowledgment</h3>\n<p><b>I accept this offer. I understand my employment is at will, as described above.</b></p>",
  "employerFields": [
   {
    "key": "position",
    "label": "Position",
    "type": "text",
    "fromEmployee": "position"
   },
   {
    "key": "start_date",
    "label": "Start date",
    "type": "text",
    "default": "December 7, 2026"
   },
   {
    "key": "letter_date",
    "label": "Letter date",
    "type": "text",
    "default": "December 7, 2026"
   },
   {
    "key": "classification",
    "label": "Classification",
    "type": "choice",
    "options": [
     "Non-exempt (hourly, overtime eligible)",
     "Exempt (salaried)"
    ]
   },
   {
    "key": "schedule",
    "label": "Schedule",
    "type": "choice",
    "options": [
     "Full-time",
     "Part-time"
    ]
   },
   {
    "key": "expected_hours",
    "label": "Expected hours (e.g. about 40 hours per week, Mon-Fri)",
    "type": "text"
   },
   {
    "key": "pay_rate",
    "label": "Pay rate (e.g. $20.00 per hour)",
    "type": "text"
   },
   {
    "key": "pay_schedule",
    "label": "Pay schedule",
    "type": "choice",
    "default": "Biweekly",
    "options": [
     "Weekly",
     "Biweekly",
     "Semi-monthly"
    ]
   },
   {
    "key": "payday",
    "label": "Regular payday (e.g. every other Friday)",
    "type": "text",
    "default": "Every other Friday, for the two-week pay period (Sunday through Saturday) that ended the day before"
   },
   {
    "key": "benefits",
    "label": "Vacation / PTO, holidays, benefits",
    "type": "text",
    "default": "None at this time beyond those required by law"
   }
  ]
 },
 {
  "code": "INFO",
  "sort": 20,
  "title": "Employee Information and Emergency Contact",
  "body": "\n<p>Please fill in your information below. The Hospital uses it only for payroll, required records, and emergencies, and keeps it private.</p>\n<p><b>Emergency contact.</b> The person you list may be contacted if you are injured or become ill at work, or in another emergency. Under California's Workplace Know Your Rights Act, you may also choose whether the Hospital should notify this person if you are arrested or detained at work, or during work hours when the Hospital knows of it.</p>\n<p><b>Direct deposit</b> is voluntary and is set up separately on paper or through the payroll provider. Bank account numbers are not collected on this iPad.</p>\n<p><b>I confirm that the information I entered is correct. I will tell the Hospital if it changes.</b></p>",
  "fields": [
   {
    "key": "legal_name",
    "label": "Legal name",
    "type": "text",
    "required": true
   },
   {
    "key": "preferred_name",
    "label": "Preferred name",
    "type": "text"
   },
   {
    "key": "address",
    "label": "Home address",
    "type": "textarea",
    "required": true
   },
   {
    "key": "mobile",
    "label": "Mobile phone",
    "type": "tel",
    "required": true
   },
   {
    "key": "email",
    "label": "Personal email",
    "type": "email"
   },
   {
    "key": "dob",
    "label": "Date of birth (for payroll and benefits only)",
    "type": "date"
   },
   {
    "key": "language",
    "label": "Preferred language for work documents",
    "type": "choice",
    "options": [
     "English",
     "Spanish",
     "Other"
    ],
    "required": true
   },
   {
    "key": "language_other",
    "label": "If other, which language?",
    "type": "text"
   },
   {
    "key": "license",
    "label": "License / permit number and expiration (RVT, VACSP), if any",
    "type": "text"
   },
   {
    "key": "ec1_name",
    "label": "Emergency contact 1: name",
    "type": "text",
    "required": true
   },
   {
    "key": "ec1_relationship",
    "label": "Emergency contact 1: relationship",
    "type": "text",
    "required": true
   },
   {
    "key": "ec1_phone",
    "label": "Emergency contact 1: phone",
    "type": "tel",
    "required": true
   },
   {
    "key": "ec2_name",
    "label": "Emergency contact 2: name",
    "type": "text"
   },
   {
    "key": "ec2_relationship",
    "label": "Emergency contact 2: relationship",
    "type": "text"
   },
   {
    "key": "ec2_phone",
    "label": "Emergency contact 2: phone",
    "type": "tel"
   },
   {
    "key": "kyr_notify",
    "label": "If I am arrested or detained at work or during work hours:",
    "type": "choice",
    "options": [
     "Yes, notify my emergency contact",
     "No, do not notify"
    ],
    "required": true
   }
  ]
 },
 {
  "code": "CONF",
  "sort": 30,
  "title": "Confidentiality, Client Data & EHR Use Agreement",
  "body": "\n<p>In my work at Firestone Animal Hospital, operated by VZ Veterinary Service Inc, I will see client and patient information. I agree to the following.</p>\n<ol>\n<li><b>Client and patient information is confidential.</b> This includes names, addresses, phone numbers, payment information, medical records, test results, and photos. I will use it only to do my job.</li>\n<li><b>Records are released only by hospital procedure.</b> I will not give records or information to anyone, including other clinics, family members, or police, except as the veterinarian or the records-release procedure allows.</li>\n<li><b>System access.</b> I will use only my own login for the practice management software (Cornerstone, later ezyVet). I will not share my password or look up records I do not need for my work.</li>\n<li><b>Photos and social media.</b> I will not post photos, videos, or details of patients, clients, or the hospital on personal social media without written approval from the hospital and, for a patient, the client.</li>\n<li><b>Controlled substances and drug information.</b> I will not share safe codes, keys, or inventory records, and I will report any missing drug right away.</li>\n<li><b>Returning property.</b> When my employment ends, I will return keys, badges, devices, and any records, and I will not keep copies.</li>\n</ol>\n<p>This agreement does not limit my right to discuss my own wages, hours, or working conditions, to report possible violations of law to a government agency, or to take part in any legally protected activity. It does not restrict my ability to work for another employer after I leave.</p>\n<p><b>I have read and agree to this Confidentiality, Client Data &amp; EHR Use Agreement.</b></p>"
 },
 {
  "code": "HANDBOOK",
  "sort": 40,
  "title": "Employee Handbook, Core Policies, and Acknowledgment",
  "body": "\n<h3>1. Employment basics, equal opportunity and harassment prevention</h3>\n<p><b>Welcome.</b> This handbook explains the core policies of VZ Veterinary Service Inc, dba Firestone Animal Hospital (\"the Hospital\"). It is not a contract. The Hospital may change these policies, and will tell you in writing when it does. Where California or federal law gives you more rights than this handbook, the law applies.</p>\n<p><b>At-will employment.</b> Employment is at will. You or the Hospital may end it at any time, with or without cause or notice. Only a written agreement signed by the Hospital's President can change this.</p>\n<p><b>Equal employment opportunity.</b> The Hospital does not discriminate in hiring, pay, promotion, discipline, or any other part of employment based on race, color, religion (including religious dress and grooming), sex, gender, gender identity or expression, sexual orientation, pregnancy, childbirth, breastfeeding or related conditions, national origin, ancestry, age (40 and over), physical or mental disability, medical condition, genetic information, marital status, military or veteran status, reproductive health decisions, or any other basis protected by law. The Hospital provides reasonable accommodation for disability, pregnancy, and religion, unless it causes undue hardship. Ask the President to start the process.</p>\n<p><b>Harassment, discrimination and retaliation are not allowed.</b> This includes conduct by coworkers, the President, clients, vendors, and visitors. Examples of prohibited conduct:</p>\n<ul>\n<li>Unwanted sexual advances, requests for sexual favors, or touching</li>\n<li>Sexual or offensive jokes, slurs, comments, images, texts, or social media posts</li>\n<li>Comments or treatment based on any protected characteristic above</li>\n<li>Threats, or treating someone worse because they made a complaint or took part in an investigation</li>\n</ul>\n<p><b>How to report.</b> You may report in writing or verbally to any of the following. You do not have to report to the person you are complaining about.</p>\n<ul>\n<li>Sung-Do Pae, DVM, President: (405) 894-4102, sdpae3@gmail.com</li>\n<li>The California Civil Rights Department (CRD) or the U.S. Equal Employment Opportunity Commission (EEOC)</li>\n</ul>\n<p><b>What happens next.</b> The Hospital will respond promptly, investigate fairly and as confidentially as possible, and keep you informed. If misconduct is found, the Hospital will take appropriate action. No one will be punished for making a good-faith complaint or helping with an investigation.</p>\n<p><b>Training.</b> Every employee completes sexual harassment prevention training within 6 months of hire and every 2 years: 1 hour for staff and 2 hours for supervisors.</p>\n\n<h3>2. Pay, hours and breaks</h3>\n<p><b>Workweek and pay.</b> The workweek runs from Sunday 12:00 AM to Saturday 11:59 PM. Employees are paid biweekly (every two weeks). Each pay period is two workweeks, Sunday through Saturday, and payday is the Friday after the pay period ends. If payday falls on a holiday, you will be paid on the last business day before it. Your pay stub lists your hours, rates, deductions, and sick leave balance. Report any pay error to the President right away; it will be corrected promptly.</p>\n<p><b>Timekeeping (non-exempt employees).</b></p>\n<ul>\n<li>Record your actual start time, meal breaks, and end time every day using the time clock on the front-desk iPad.</li>\n<li>Do not work \"off the clock\", including before clocking in, after clocking out, or by phone or text from home. All time worked is paid.</li>\n<li>Never record time for another employee or change a time record without approval. Errors are fixed by the President with your sign-off.</li>\n</ul>\n<p><b>Overtime.</b> Non-exempt employees are paid 1.5 times the regular rate for hours over 8 in a workday (up to 12) and over 40 in a workweek, and for the first 8 hours on the seventh consecutive day of work in a workweek. Double the regular rate is paid for hours over 12 in a workday and for hours over 8 on the seventh consecutive day. Overtime should be approved in advance when possible, but all overtime worked is paid, approved or not.</p>\n<p><b>Meal breaks.</b></p>\n<ul>\n<li>If you work more than 5 hours, you get an unpaid, uninterrupted 30-minute meal break that starts before the end of your 5th hour.</li>\n<li>If you work more than 10 hours, you get a second 30-minute meal break before the end of your 10th hour.</li>\n<li>During a meal break you are relieved of all duty and may leave the premises.</li>\n<li>If your total work period is no more than 6 hours, the first meal break may be waived by mutual consent. If you work no more than 12 hours, the second meal break may be waived by mutual consent, but only if the first was not waived. Waivers are put in writing.</li>\n</ul>\n<p><b>Rest breaks.</b> You get a paid 10-minute rest break for every 4 hours worked or major fraction of 4 hours, taken near the middle of each work period when practical. More than 2 hours counts as a major fraction. No rest break is required if you work less than 3.5 hours in a day.</p>\n<p><b>Missed breaks.</b> If you miss, shorten, or are interrupted during a meal or rest break, record it and tell the President. The Hospital will pay one extra hour at your regular rate for each workday a meal break is not provided, and one extra hour for each workday a rest break is not provided. No one may pressure you to skip a break.</p>\n<p><b>Minimum wage.</b> You will always be paid at least the applicable minimum wage: $16.90 per hour in 2026 and $17.40 per hour from January 1, 2027.</p>\n\n<h3>3. Sick leave, lactation, safety and conduct</h3>\n<p><b>Paid sick leave.</b> You receive paid sick leave as California law requires. Method: the Hospital gives you 40 hours or 5 days of paid sick leave, whichever is more, at the start of each 12-month period. Your first period starts on your first day of work with the Hospital (for staff who start on December 7, 2026, each period runs December 7 to December 6). You may use it for your own illness, injury, or preventive care, or for a family member's, and for purposes related to domestic violence, sexual assault, or stalking. Give reasonable advance notice when the need is foreseeable, and otherwise as soon as practical. The Hospital will not ask for the medical reason or retaliate for lawful use. You may begin using sick leave after your 90th day of employment. Because the full amount is given at the start of each period, unused sick leave does not carry over to the next period. Unused sick leave is not paid out when employment ends. Your available balance is shown on your pay stub or a written notice each payday. Sick leave earned while working for the previous owner of Firestone Animal Hospital is not carried over; the Hospital is a new employer, and your first 40 hours or 5 days start on your first day with the Hospital.</p>\n<p><b>Lactation.</b> You may take break time to express milk, and the Hospital will provide a private space, other than a restroom, near your work area with a place to sit, a surface, and access to electricity and a sink and refrigerator nearby. Ask the President for an accommodation; the Hospital will respond in writing if it cannot provide one. On request, the Hospital will designate a private room with a door that locks, such as the President's office, for this use; while it is being used for lactation, that use comes first. You have the right to file a complaint with the California Labor Commissioner if you believe your lactation rights were violated.</p>\n<p><b>Safety.</b></p>\n<ul>\n<li>Follow the Injury and Illness Prevention Program and Workplace Violence Prevention Plan.</li>\n<li>Report every injury, bite, scratch, needle stick, or exposure to the President right away, even if it seems minor.</li>\n<li>Use protective equipment, including radiation shielding and dosimeters, as instructed.</li>\n<li>You will not be punished for reporting a safety concern or an injury.</li>\n</ul>\n<p><b>Controlled substances.</b> Only licensed staff, or assistants with a valid Veterinary Assistant Controlled Substance Permit designated by a veterinarian, may handle controlled substances. Follow the controlled substance SOP. Report any loss or discrepancy immediately.</p>\n<p><b>Scope of work.</b> RVTs and assistants may not perform surgery, diagnose, give a prognosis, or prescribe. Do only the tasks you are trained and permitted to do. RVTs, assistants, and permit holders wear a name tag in 18-point type in public areas.</p>\n<p><b>Confidentiality.</b> Follow the Confidentiality, Client Data &amp; EHR Use Agreement. Nothing in this handbook stops you from discussing your own pay or working conditions, or from contacting a government agency.</p>\n<p><b>Conduct.</b> Treat clients, patients, and coworkers with respect. Examples of serious misconduct include theft, falsifying records, drug or alcohol impairment at work, animal mistreatment, violence or threats, and breaking confidentiality. The Hospital may take any action it considers appropriate, up to termination.</p>\n\n<h3>4. Handbook acknowledgment</h3>\n<p><b>I received the Employee Handbook, Core Policies of VZ Veterinary Service Inc, dba Firestone Animal Hospital. I understand that I should read it and ask the President about anything I do not understand. I understand it is not a contract, that my employment is at will, and that the Hospital may change its policies with written notice. I know how to report harassment, discrimination, retaliation, safety concerns, and pay errors.</b></p>"
 },
 {
  "code": "NOTICE",
  "sort": 15,
  "consent": false,
  "employerSig": true,
  "title": "Notice to Employee (Labor Code Section 2810.5)",
  "employerFields": [
   {
    "key": "start_date",
    "label": "Start date",
    "type": "text",
    "default": "December 7, 2026"
   },
   {
    "key": "phone",
    "label": "Hospital telephone",
    "type": "text",
    "default": "(562) 928-1341"
   },
   {
    "key": "pay_rate",
    "label": "Rate(s) of pay (e.g. $21.00 per hour)",
    "type": "text"
   },
   {
    "key": "rate_by",
    "label": "Rate by",
    "type": "choice",
    "options": [
     "Hour",
     "Salary",
     "Shift",
     "Day",
     "Week",
     "Other"
    ]
   },
   {
    "key": "ot_rate",
    "label": "Overtime rate(s) of pay (e.g. $31.50 per hour; double time $42.00 per hour)",
    "type": "text"
   },
   {
    "key": "written_agreement",
    "label": "Written agreement on rates",
    "type": "choice",
    "options": [
     "Yes, the Offer Letter, and it contains all rates and bases of pay",
     "No"
    ]
   },
   {
    "key": "allowances",
    "label": "Meal or lodging allowances claimed as part of minimum wage",
    "type": "text",
    "default": "None"
   },
   {
    "key": "payday",
    "label": "Regular payday (e.g. every other Friday)",
    "type": "text",
    "default": "Every other Friday, for the two-week pay period (Sunday through Saturday) that ended the day before"
   },
   {
    "key": "wc_carrier",
    "label": "Workers' comp insurance carrier name",
    "type": "text",
    "default": "Preferred Employers Insurance Company"
   },
   {
    "key": "wc_address",
    "label": "Workers' comp carrier address",
    "type": "text",
    "default": "PO Box 85478, San Diego, CA 92186-5478"
   },
   {
    "key": "wc_phone",
    "label": "Workers' comp carrier telephone",
    "type": "text",
    "default": "888-472-9001"
   },
   {
    "key": "wc_policy",
    "label": "Workers' comp policy number",
    "type": "text",
    "default": "PEG832537965"
   },
   {
    "key": "sick_leave",
    "label": "Paid sick leave (check one)",
    "type": "choice",
    "default": "Employer provides no less than 40 hours (or 5 days) of paid sick leave at the beginning of each 12-month period",
    "options": [
     "Accrues paid sick leave only pursuant to the minimum requirements stated in Labor Code §245 et seq. with no other employer policy providing additional or different terms",
     "Accrues paid sick leave pursuant to the employer's policy which satisfies or exceeds the accrual, carryover, and use requirements of Labor Code §246",
     "Employer provides no less than 40 hours (or 5 days) of paid sick leave at the beginning of each 12-month period"
    ]
   },
   {
    "key": "disaster",
    "label": "State or federal emergency/disaster declaration for Los Angeles County issued within 30 days before the start date that may affect health and safety",
    "type": "text",
    "default": "None"
   }
  ],
  "body": "\n<p style=\"text-align:center\"><b>NOTICE TO EMPLOYEE</b><br>Labor Code section 2810.5</p>\n<h3>Employee</h3>\n<p>Employee name: <b>{{employee_name}}</b><br>Start date: {{e:start_date}}</p>\n<h3>Employer</h3>\n<p>Legal name of hiring employer: <b>VZ Veterinary Service Inc</b><br>\nIs the hiring employer a staffing agency/business (temporary services agency, employee leasing company, or PEO)? <b>No</b><br>\nOther names the business uses (DBA): Firestone Animal Hospital<br>\nPhysical address of main office: 7539 Firestone Blvd, Downey, CA 90241<br>\nMailing address: same as above<br>\nTelephone: {{e:phone}}</p>\n<h3>Wage information</h3>\n<p>Rate(s) of pay: {{e:pay_rate}} &nbsp; Rate by: {{e:rate_by}}<br>\nOvertime rate(s) of pay: {{e:ot_rate}}<br>\nDoes a written agreement exist providing the rate(s) of pay? {{e:written_agreement}}<br>\nAllowances taken toward minimum wage (meals, lodging): {{e:allowances}}. (Note: Your signature on this notice does not constitute a \"voluntary written agreement\" as required under the law between the employer and employee in order to credit any meals or lodging against the minimum wage.)<br>\nRegular payday: {{e:payday}}</p>\n<h3>Workers' compensation</h3>\n<p>Insurance carrier: {{e:wc_carrier}}<br>Address: {{e:wc_address}}<br>Telephone: {{e:wc_phone}}<br>Policy number: {{e:wc_policy}}</p>\n<h3>Paid sick leave</h3>\n<p>Unless exempt, the employee identified on this notice is entitled to minimum requirements for paid sick leave under state law, which provides that an employee: may accrue paid sick leave and may request and use up to 5 days or 40 hours of accrued paid sick leave per year; may not be terminated or retaliated against for using or requesting the use of accrued paid sick leave; and has the right to file a complaint against an employer who retaliates or discriminates against an employee for requesting or using accrued sick days, for opposing any practice prohibited by state law, for filing a complaint with the Labor Commissioner, for alleging a violation of state law, cooperating in an investigation or prosecution of an alleged violation, or opposing any policy or practice prohibited by state law.</p>\n<p>The employee identified on this notice: <b>{{e:sick_leave}}</b>.</p>\n<h3>Emergency or disaster disclosure</h3>\n<p>State or federal emergency or disaster declaration applicable to the county where the employee will work, issued within 30 days before the first day of employment, that may affect the employee's health and safety during employment: {{e:disaster}}</p>\n<h3>Acknowledgement of receipt</h3>\n<p>Employer representative: Sung-Do Pae, DVM, President</p>\n{{employer_signature}}\n<p>Labor Code section 2810.5(b) requires that the employer notify you in writing of any changes to the information set forth in this notice within seven calendar days after the time of the changes, unless one of the following applies: (a) all changes are reflected on a timely wage statement furnished in accordance with Labor Code section 226; or (b) notice of all changes is provided in another writing required by law within seven days of the changes.</p>\n<p>This notice is based on the Labor Commissioner's template (DLSE-NTE, rev. 11/2023). You may ask for a paper copy at any time.</p>\n<h3>Employee acknowledgement</h3>\n<p><b>I received this Notice to Employee. The employee's signature on this notice merely constitutes acknowledgement of receipt.</b></p>"
 },
 {
  "code": "RECEIPT",
  "sort": 50,
  "title": "Packet Receipt Acknowledgment",
  "body": "\n<p>Check each item you received on your first day of work with VZ Veterinary Service Inc, dba Firestone Animal Hospital. Items given on paper are listed here so there is one record of what you received.</p>\n<p>This acknowledgment confirms that I received the items I checked. It is not a contract of employment.</p>",
  "fields": [
   {
    "key": "items",
    "label": "I received:",
    "type": "checks",
    "options": [
     "Offer Letter and At-Will Employment Acknowledgment",
     "Notice to Employee (Labor Code 2810.5)",
     "State Disability Insurance pamphlet (DE 2515)",
     "Paid Family Leave pamphlet (DE 2511)",
     "Workers' compensation new-hire pamphlet",
     "Sexual harassment prevention information and how to report a complaint",
     "Employee Handbook, Core Policies",
     "Workplace Know Your Rights notice (Labor Commissioner model notice)"
    ]
   },
   {
    "key": "notice_language",
    "label": "Language of the Notice to Employee I received",
    "type": "choice",
    "options": [
     "English",
     "Spanish",
     "Other"
    ]
   },
   {
    "key": "other",
    "label": "Other items received (optional)",
    "type": "text"
   }
  ]
 }
];
