# Role wording ("edit text", "secure edit text", "button") is VoiceOver's usual
# English output in Safari, but confirm it against your macOS/VoiceOver version
# and verbosity settings before treating these assertions as a baseline.
Feature: Sign-in accessibility

  Background:
    Given VoiceOver is running
    And I am on the sign-in page

  Scenario: Page has a level-one heading
    When I move to the next heading
    Then the announcement should contain "Sign in"
    And the announcement should contain "heading level 1"

  Scenario: Email field is announced with its label
    When I navigate to the "Email address" field
    Then the announcement should contain "Email address"
    And the announcement should contain "edit text"

  Scenario: Password field is announced as secure
    When I navigate to the "Password" field
    Then the announcement should contain "Password"
    And the announcement should contain "secure"

  Scenario: Submit control is a button
    When I navigate to the "Sign in, button" button
    Then the announcement should contain "button"

  Scenario: Help control announces that it opens a dialog
    When I navigate to the "Need help" button
    Then the announcement should contain "Need help?"
    And the announcement should contain "button"
