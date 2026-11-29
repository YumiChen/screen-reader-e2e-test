Feature: Dialog and dynamic content

  Background:
    Given VoiceOver is running
    And I am on the sign-in page

  Scenario: Help dialog is announced when opened
    When I navigate to the "Need help" button
    And I activate the current item
    And I wait 800 ms
    Then the announcement should contain "Sign-in help"

  # VoiceOver has no API for its full speech history, so a polite live-region
  # update is only seen if it is the last phrase when we read it.
  @optional
  Scenario: Status update is announced
    When I navigate to the "Refresh status" button
    And I activate the current item
    And I wait 1500 ms
    Then the announcement should contain "Status refreshed"

  Scenario: Empty submit announces validation errors
    When I navigate to the "Sign in, button" button
    And I activate the current item
    And I wait 800 ms
    Then the announcement should match /required/
