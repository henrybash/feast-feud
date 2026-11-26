THANKSGIVING PHOTO BOOTH - BOOTH COMPUTER
=========================================

Put this folder on the Windows computer that has the webcam and the 4x6 printer
(e.g. on the Desktop), then double-click Start-Booth.bat.

What it does
  - Starts the print agent (minimised window "Thanksgiving Print Agent"). It prints each
    photo on this computer's Windows DEFAULT printer and reports the printer's status,
    paper and queue to the admin panel.
  - Opens the booth full screen in Chrome. The first time, it pairs this computer with the
    server automatically using BOOTH_KEY from booth-settings.txt.
  - Press Alt+F4 to close the booth. Close the print agent window to stop printing.

Before the party
  1. Install Google Chrome.
  2. Windows Settings > Printers: make the 4x6 photo printer the DEFAULT printer. In its
     printing preferences, choose 4x6 in / 10x15 cm paper and borderless if offered.
  3. Plug in the webcam. When Chrome asks, allow the camera.
  4. Run Start-Booth.bat and take a test print. In the admin panel (/remote-admin) the
     Overview shows "Booth screen connected" and "Print agent connected".

Staff on the booth screen
  - Tap the title at the top of the booth 3 times, then enter the staff PIN: print queue,
    recent photos, close the booth, open the admin panel.

If PowerShell scripts are blocked, Start-PrintAgent.bat already runs the agent with
"-ExecutionPolicy Bypass". If Windows SmartScreen warns about the .bat files, choose
"More info" > "Run anyway".
