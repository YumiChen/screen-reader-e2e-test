Feature: Sign-in accessibility

  Background:
    Given VoiceOver is running
    And I am on the sign-in page

  Scenario: Email field is announced correctly
    When I navigate to the "Email address" field
    Then the announcement should contain "Email address"
    And the announcement should contain "edit text"

  Scenario: Password field is announced correctly
    When I navigate to the "Password" field
    Then the announcement should contain "Password"
    And the announcement should contain "secure"

  Scenario: Validation error is announced
    When I navigate to the "Sign in, button" button
    And I activate the current item
    And I wait 800 ms
    Then the announcement should match /required/
